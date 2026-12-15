import {
  BadGatewayException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { and, eq, gt, inArray, isNull, lt } from 'drizzle-orm';
import { createHash, randomBytes } from 'node:crypto';
import type {
  BookingCreateInput,
  BookingCreated,
  BookingSummary,
  PublicBusiness,
} from '@slotwise/shared';
import { DatabaseService } from '../db/database.service.js';
import {
  bookings,
  businesses,
  serviceStaff,
  services,
  staff,
  workingHours,
} from '../db/schema.js';
import {
  chooseStaff,
  computeSlots,
  localDay,
  type Busy,
} from '../slots/slots.js';
import { depositDue } from '../billing/plan.js';
import { PaymentsGateway, webUrl } from '../payments/payments.gateway.js';
import {
  DepositsService,
  EXCLUSION_VIOLATION,
  HOLD_MS,
  paymentState,
  pgCode,
} from './deposits.service.js';

const HORIZON_DAYS = 31;
const TAKEN = 'This time was just taken. Please pick another time.';

const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

interface Context {
  business: typeof businesses.$inferSelect;
  service: typeof services.$inferSelect;
  staff: { id: string; name: string }[];
}

@Injectable()
export class BookingService {
  private readonly logger = new Logger(BookingService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly deposits: DepositsService,
    private readonly payments: PaymentsGateway,
  ) {}

  async business(slug: string): Promise<PublicBusiness> {
    const { db } = this.database;
    const [business] = await db
      .select()
      .from(businesses)
      .where(eq(businesses.slug, slug));
    if (!business) throw new NotFoundException();

    const rows = await db
      .select({ service: services, staffId: staff.id, staffName: staff.name })
      .from(services)
      .innerJoin(serviceStaff, eq(serviceStaff.serviceId, services.id))
      .innerJoin(staff, eq(serviceStaff.staffId, staff.id))
      .where(
        and(
          eq(services.businessId, business.id),
          isNull(services.archivedAt),
          isNull(staff.archivedAt),
        ),
      )
      .orderBy(services.name, staff.name);

    const byService = new Map<string, PublicBusiness['services'][number]>();
    for (const row of rows) {
      const entry = byService.get(row.service.id) ?? {
        id: row.service.id,
        name: row.service.name,
        durationMinutes: row.service.durationMinutes,
        priceCents: row.service.priceCents,
        depositCents: depositDue(business.plan, row.service.depositCents),
        staff: [],
      };
      entry.staff.push({ id: row.staffId, name: row.staffName });
      byService.set(row.service.id, entry);
    }
    return {
      slug: business.slug,
      name: business.name,
      timeZone: business.timeZone,
      services: [...byService.values()],
    };
  }

  /** Start times (ISO) for a service, for one staff member or for anyone who performs it. */
  async slots(
    slug: string,
    serviceId: string,
    staffId?: string,
  ): Promise<string[]> {
    const context = await this.context(slug, serviceId);
    const candidates = this.candidates(context, staffId);
    const { slotsByStaff } = await this.compute(
      context,
      candidates.map((c) => c.id),
    );
    const all = new Set<number>();
    for (const slots of slotsByStaff.values())
      for (const ms of slots) all.add(ms);
    return [...all]
      .sort((a, b) => a - b)
      .map((ms) => new Date(ms).toISOString());
  }

  async create(
    slug: string,
    input: BookingCreateInput,
  ): Promise<BookingCreated> {
    const context = await this.context(slug, input.serviceId);
    const candidates = this.candidates(context, input.staffId);
    const start = Date.parse(input.start);
    const { slotsByStaff, busyByStaff } = await this.compute(
      context,
      candidates.map((c) => c.id),
    );

    const free = candidates.filter((c) =>
      slotsByStaff.get(c.id)?.includes(start),
    );
    const day = localDay(start, context.business.timeZone);
    const token = randomBytes(32).toString('base64url');
    const end = start + context.service.durationMinutes * 60_000;
    const deposit = depositDue(
      context.business.plan,
      context.service.depositCents,
    );
    if (deposit > 0) this.payments.requireConfigured();
    const holdExpiresAt = deposit > 0 ? new Date(Date.now() + HOLD_MS) : null;

    // "Anyone": try the least busy free staff member first; if the database
    // refuses (someone else just took them), try the next.
    const remaining = free.map((c) => c.id);
    while (remaining.length > 0) {
      const staffId = chooseStaff(
        remaining.map((id) => ({
          staffId: id,
          bookingsThatDay: (busyByStaff.get(id) ?? []).filter(
            (busy) => localDay(busy.start, context.business.timeZone) === day,
          ).length,
        })),
      )!;
      let bookingId: string;
      try {
        [{ id: bookingId }] = await this.database.db
          .insert(bookings)
          .values({
            businessId: context.business.id,
            staffId,
            serviceId: context.service.id,
            startAt: new Date(start),
            endAt: new Date(end),
            customerName: input.name,
            customerEmail: input.email,
            customerPhone: input.phone,
            manageTokenHash: hashToken(token),
            ...(deposit > 0
              ? {
                  status: 'pending_payment',
                  depositCents: deposit,
                  holdExpiresAt,
                }
              : {}),
          })
          .returning({ id: bookings.id });
      } catch (error) {
        if (pgCode(error) !== EXCLUSION_VIOLATION) throw error;
        remaining.splice(remaining.indexOf(staffId), 1);
        continue;
      }
      const chosen = candidates.find((c) => c.id === staffId)!;
      const checkout =
        deposit > 0
          ? await this.openCheckout(context, bookingId, {
              token,
              deposit,
              holdExpiresAt: holdExpiresAt!,
              email: input.email,
              start,
              staffName: chosen.name,
            })
          : null;
      const created = {
        status: deposit > 0 ? 'pending_payment' : 'confirmed',
        depositCents: deposit,
        paidAt: null,
        checkoutUrl: checkout?.url ?? null,
        holdExpiresAt,
      } as const;
      return {
        manageToken: token,
        checkoutUrl: created.checkoutUrl,
        booking: this.summary(context, chosen.name, start, end, created),
      };
    }
    throw new ConflictException(TAKEN);
  }

  /** Opens the Stripe checkout for a held booking; a failure frees the slot. */
  private async openCheckout(
    context: Context,
    bookingId: string,
    hold: {
      token: string;
      deposit: number;
      holdExpiresAt: Date;
      email: string;
      start: number;
      staffName: string;
    },
  ) {
    const when = new Intl.DateTimeFormat('en-US', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: context.business.timeZone,
    }).format(hold.start);
    try {
      const session = await this.payments.createDepositCheckout({
        bookingId,
        amountCents: hold.deposit,
        name: `Deposit: ${context.service.name} at ${context.business.name}`,
        description: `${when} with ${hold.staffName}. Not refunded on cancel.`,
        customerEmail: hold.email,
        expiresAt: hold.holdExpiresAt,
        successUrl: `${webUrl()}/booking/${hold.token}?paid=1`,
        cancelUrl: `${webUrl()}/booking/${hold.token}`,
      });
      await this.database.db
        .update(bookings)
        .set({ checkoutSessionId: session.id, checkoutUrl: session.url })
        .where(eq(bookings.id, bookingId));
      return session;
    } catch (error) {
      this.logger.error(
        `Stripe checkout failed for booking ${bookingId}`,
        error,
      );
      await this.database.db
        .update(bookings)
        .set({ status: 'expired' })
        .where(eq(bookings.id, bookingId));
      throw new BadGatewayException(
        'The payment page could not be opened. Please try again.',
      );
    }
  }

  async view(token: string): Promise<BookingSummary> {
    await this.deposits.expireHolds();
    const found = await this.byToken(token);
    if (found.booking.checkoutSessionId && !found.booking.paidAt) {
      // Back from Stripe, perhaps before the webhook arrived.
      try {
        await this.deposits.refresh(found.booking);
      } catch (error) {
        this.logger.warn(
          `Could not check the payment with Stripe: ${String(error)}`,
        );
      }
      return this.summaryOf(await this.byToken(token));
    }
    return this.summaryOf(found);
  }

  async cancel(token: string): Promise<BookingSummary> {
    await this.deposits.expireHolds();
    const found = await this.byToken(token);
    if (
      found.booking.status === 'cancelled' ||
      found.booking.status === 'expired'
    ) {
      return this.summaryOf(found);
    }
    if (found.booking.startAt.getTime() <= Date.now()) {
      throw new ConflictException(
        'This booking has already started and can no longer be cancelled',
      );
    }
    await this.database.db
      .update(bookings)
      .set({ status: 'cancelled' })
      .where(eq(bookings.id, found.booking.id));
    if (
      found.booking.status === 'pending_payment' &&
      found.booking.checkoutSessionId
    ) {
      // Close the payment page so the cancelled hold cannot be paid.
      await this.payments
        .expireCheckout(found.booking.checkoutSessionId)
        .catch((error: unknown) =>
          this.logger.warn(
            `Could not close the Stripe checkout: ${String(error)}`,
          ),
        );
    }
    return this.summaryOf(await this.byToken(token));
  }

  private async context(slug: string, serviceId: string): Promise<Context> {
    const { db } = this.database;
    const [business] = await db
      .select()
      .from(businesses)
      .where(eq(businesses.slug, slug));
    if (!business) throw new NotFoundException();
    const [service] = await db
      .select()
      .from(services)
      .where(
        and(
          eq(services.id, serviceId),
          eq(services.businessId, business.id),
          isNull(services.archivedAt),
        ),
      );
    if (!service) throw new NotFoundException();
    const people = await db
      .select({ id: staff.id, name: staff.name })
      .from(serviceStaff)
      .innerJoin(staff, eq(serviceStaff.staffId, staff.id))
      .where(
        and(eq(serviceStaff.serviceId, service.id), isNull(staff.archivedAt)),
      )
      .orderBy(staff.name);
    return { business, service, staff: people };
  }

  private candidates(context: Context, staffId?: string) {
    if (!staffId) return context.staff;
    const one = context.staff.find((member) => member.id === staffId);
    if (!one) throw new NotFoundException();
    return [one];
  }

  private async compute(context: Context, staffIds: string[]) {
    const slotsByStaff = new Map<string, number[]>();
    const busyByStaff = new Map<string, Busy[]>();
    if (staffIds.length === 0) return { slotsByStaff, busyByStaff };

    const { db } = this.database;
    await this.deposits.expireHolds();
    const now = Date.now();
    const horizon = new Date(now + HORIZON_DAYS * 24 * 60 * 60_000);
    const [hours, booked] = await Promise.all([
      db
        .select()
        .from(workingHours)
        .where(inArray(workingHours.staffId, staffIds)),
      db
        .select({
          staffId: bookings.staffId,
          start: bookings.startAt,
          end: bookings.endAt,
        })
        .from(bookings)
        .where(
          and(
            inArray(bookings.staffId, staffIds),
            inArray(bookings.status, ['confirmed', 'pending_payment']),
            gt(bookings.endAt, new Date(now)),
            lt(bookings.startAt, horizon),
          ),
        ),
    ]);

    for (const id of staffIds) {
      const busy = booked
        .filter((row) => row.staffId === id)
        .map((row) => ({ start: row.start.getTime(), end: row.end.getTime() }));
      busyByStaff.set(id, busy);
      slotsByStaff.set(
        id,
        computeSlots({
          timeZone: context.business.timeZone,
          hours: hours.filter((h) => h.staffId === id),
          busy,
          durationMinutes: context.service.durationMinutes,
          now,
        }),
      );
    }
    return { slotsByStaff, busyByStaff };
  }

  private async byToken(token: string) {
    const [found] = await this.database.db
      .select({
        booking: bookings,
        business: businesses,
        serviceName: services.name,
        staffName: staff.name,
      })
      .from(bookings)
      .innerJoin(businesses, eq(bookings.businessId, businesses.id))
      .innerJoin(services, eq(bookings.serviceId, services.id))
      .innerJoin(staff, eq(bookings.staffId, staff.id))
      .where(eq(bookings.manageTokenHash, hashToken(token)));
    if (!found) throw new NotFoundException();
    return found;
  }

  private summaryOf(
    found: Awaited<ReturnType<BookingService['byToken']>>,
  ): BookingSummary {
    return {
      business: found.business.name,
      timeZone: found.business.timeZone,
      service: found.serviceName,
      staff: found.staffName,
      start: found.booking.startAt.toISOString(),
      end: found.booking.endAt.toISOString(),
      ...this.paymentPart(found.booking),
    };
  }

  private paymentPart(
    booking: Pick<
      typeof bookings.$inferSelect,
      'status' | 'depositCents' | 'paidAt' | 'checkoutUrl' | 'holdExpiresAt'
    >,
  ) {
    const awaiting = booking.status === 'pending_payment';
    return {
      status: booking.status,
      depositCents: booking.depositCents,
      payment: paymentState(booking),
      checkoutUrl: awaiting ? booking.checkoutUrl : null,
      holdExpiresAt:
        awaiting && booking.holdExpiresAt
          ? booking.holdExpiresAt.toISOString()
          : null,
    };
  }

  private summary(
    context: Context,
    staffName: string,
    start: number,
    end: number,
    booking: Parameters<BookingService['paymentPart']>[0],
  ): BookingSummary {
    return {
      business: context.business.name,
      timeZone: context.business.timeZone,
      service: context.service.name,
      staff: staffName,
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
      ...this.paymentPart(booking),
    };
  }
}
