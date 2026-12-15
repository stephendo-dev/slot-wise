import { Injectable, Logger } from '@nestjs/common';
import { and, eq, lte } from 'drizzle-orm';
import type { PaymentState } from '@slotwise/shared';
import { DatabaseService } from '../db/database.service.js';
import { bookings } from '../db/schema.js';
import { PaymentsGateway } from '../payments/payments.gateway.js';

/**
 * A hold lasts 31 minutes: the checkout session ends at the same moment, and
 * Stripe wants that at least 30 minutes after the session is created, which
 * happens just after the hold starts.
 */
export const HOLD_MS = 31 * 60_000;

export const EXCLUSION_VIOLATION = '23P01';

export function pgCode(error: unknown): string | undefined {
  for (const candidate of [
    error,
    (error as { cause?: unknown } | null)?.cause,
  ]) {
    const code = (candidate as { code?: string } | null)?.code;
    if (code) return code;
  }
  return undefined;
}

type Booking = typeof bookings.$inferSelect;

export function paymentState(
  booking: Pick<Booking, 'depositCents' | 'paidAt' | 'status'>,
): PaymentState {
  if (booking.depositCents === 0) return 'none';
  if (booking.paidAt) return booking.status === 'expired' ? 'lost' : 'paid';
  return booking.status === 'pending_payment' ? 'awaiting' : 'unpaid';
}

@Injectable()
export class DepositsService {
  private readonly logger = new Logger(DepositsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly payments: PaymentsGateway,
  ) {}

  /**
   * Ends every hold whose time is up. Postgres cannot put a clock in the
   * overlap constraint, so this runs before slots are computed, before a
   * booking is made and before a day is listed.
   */
  async expireHolds(): Promise<void> {
    await this.database.db
      .update(bookings)
      .set({ status: 'expired' })
      .where(
        and(
          eq(bookings.status, 'pending_payment'),
          lte(bookings.holdExpiresAt, new Date()),
        ),
      );
  }

  /**
   * Stripe reports the session paid (webhook or return-page check). Used by
   * both paths and safe to repeat: only the first call changes anything.
   */
  async confirm(sessionId: string): Promise<void> {
    const { db } = this.database;
    const [booking] = await db
      .select()
      .from(bookings)
      .where(eq(bookings.checkoutSessionId, sessionId));
    if (!booking || booking.paidAt) return;
    const paidAt = new Date();

    if (booking.status === 'pending_payment' || booking.status === 'expired') {
      try {
        // Paid in time, or paid after the hold ended while the slot is still
        // free: confirmed. The overlap constraint decides the second case.
        const updated = await db
          .update(bookings)
          .set({ status: 'confirmed', paidAt })
          .where(
            and(
              eq(bookings.id, booking.id),
              eq(bookings.status, booking.status),
            ),
          )
          .returning({ id: bookings.id });
        if (updated.length > 0) return;
      } catch (error) {
        if (pgCode(error) !== EXCLUSION_VIOLATION) throw error;
        this.logger.warn(
          `Deposit for booking ${booking.id} paid after its slot was taken`,
        );
      }
    }
    // Cancelled while paying, or the slot was lost: keep the status and
    // record the payment, so the owner sees it and can refund in Stripe.
    await db
      .update(bookings)
      .set({ paidAt })
      .where(eq(bookings.id, booking.id));
  }

  /** Stripe closed the session unpaid. */
  async expire(sessionId: string): Promise<void> {
    await this.database.db
      .update(bookings)
      .set({ status: 'expired' })
      .where(
        and(
          eq(bookings.checkoutSessionId, sessionId),
          eq(bookings.status, 'pending_payment'),
        ),
      );
  }

  /**
   * The customer is back from Stripe, perhaps before the webhook (the API may
   * have been asleep): ask Stripe about the session and confirm if paid.
   */
  async refresh(booking: Booking): Promise<void> {
    // An expired hold is asked about for a short while only: a payment in
    // its last seconds may come back after it ended.
    const recentlyExpired =
      booking.status === 'expired' &&
      booking.holdExpiresAt !== null &&
      Date.now() - booking.holdExpiresAt.getTime() < 15 * 60_000;
    if (
      !booking.checkoutSessionId ||
      booking.paidAt ||
      !this.payments.configured ||
      (booking.status !== 'pending_payment' && !recentlyExpired)
    ) {
      return;
    }
    const session = await this.payments.retrieveCheckout(
      booking.checkoutSessionId,
    );
    if (session.paymentStatus === 'paid') await this.confirm(session.id);
  }
}
