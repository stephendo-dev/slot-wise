import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, count, eq, isNull, lte, or } from 'drizzle-orm';
import type { BillingView, SessionInfo } from '@slotwise/shared';
import { DatabaseService } from '../db/database.service.js';
import { businesses, staff, users } from '../db/schema.js';
import {
  PaymentsGateway,
  webUrl,
  type CheckoutState,
} from '../payments/payments.gateway.js';
import { isProStatus, staffLimit } from './plan.js';

const DEMO_MESSAGE = 'The demo account cannot change the plan.';

/** The parts of a Stripe subscription the plan follows. */
export interface SubscriptionState {
  id: string;
  status: string;
  customerId: string;
  businessId: string | undefined;
}

@Injectable()
export class BillingService {
  constructor(
    private readonly database: DatabaseService,
    private readonly payments: PaymentsGateway,
  ) {}

  async view(session: SessionInfo, sessionId?: string): Promise<BillingView> {
    if (sessionId && this.payments.configured) {
      // Back from Stripe's checkout, perhaps before the webhook arrived.
      const checkout = await this.payments.retrieveCheckout(sessionId);
      if (checkout.metadata.businessId === session.business.id) {
        await this.applyCheckout(checkout, new Date());
      }
    }
    const business = await this.business(session.business.id);
    const [{ active }] = (await this.database.db
      .select({ active: count() })
      .from(staff)
      .where(
        and(eq(staff.businessId, business.id), isNull(staff.archivedAt)),
      )) as [{ active: number }];
    return {
      plan: business.plan,
      subscriptionStatus: business.subscriptionStatus,
      activeStaff: active,
      staffLimit: staffLimit(business.plan),
      canManage: business.stripeCustomerId !== null,
      isDemo: session.user.isDemo,
      paymentsConfigured: this.payments.configured,
    };
  }

  async checkout(session: SessionInfo): Promise<{ url: string }> {
    if (session.user.isDemo) throw new ForbiddenException(DEMO_MESSAGE);
    this.payments.requireConfigured();
    const business = await this.business(session.business.id);
    if (business.plan === 'pro') {
      throw new ConflictException('This business is already on Pro.');
    }
    const [owner] = await this.database.db
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, session.user.id));
    const { url } = await this.payments.createSubscriptionCheckout({
      businessId: business.id,
      customerId: business.stripeCustomerId,
      customerEmail: owner!.email,
      successUrl: `${webUrl()}/dashboard/plan?session_id={CHECKOUT_SESSION_ID}`,
      cancelUrl: `${webUrl()}/dashboard/plan`,
    });
    return { url };
  }

  async portal(session: SessionInfo): Promise<{ url: string }> {
    if (session.user.isDemo) throw new ForbiddenException(DEMO_MESSAGE);
    this.payments.requireConfigured();
    const business = await this.business(session.business.id);
    if (!business.stripeCustomerId) {
      throw new ConflictException('There is no billing account yet.');
    }
    return this.payments.createPortal(
      business.stripeCustomerId,
      `${webUrl()}/dashboard/plan`,
    );
  }

  /** A completed subscription checkout: the business is Pro. */
  async applyCheckout(checkout: CheckoutState, at: Date): Promise<void> {
    const businessId = checkout.metadata.businessId;
    if (
      checkout.mode !== 'subscription' ||
      checkout.status !== 'complete' ||
      !businessId
    ) {
      return;
    }
    await this.apply(businessId, at, {
      plan: 'pro',
      stripeCustomerId: checkout.customerId,
      stripeSubscriptionId: checkout.subscriptionId,
      subscriptionStatus: 'active',
    });
  }

  /** customer.subscription.created, .updated or .deleted. */
  async applySubscription(
    subscription: SubscriptionState,
    at: Date,
  ): Promise<void> {
    let businessId = subscription.businessId;
    if (!businessId) {
      const [row] = await this.database.db
        .select({ id: businesses.id })
        .from(businesses)
        .where(eq(businesses.stripeCustomerId, subscription.customerId));
      businessId = row?.id;
    }
    if (!businessId) return;
    await this.apply(businessId, at, {
      plan: isProStatus(subscription.status) ? 'pro' : 'free',
      stripeCustomerId: subscription.customerId,
      stripeSubscriptionId: subscription.id,
      subscriptionStatus: subscription.status,
    });
  }

  /** Applies a change unless a newer Stripe event was applied already. */
  private async apply(
    businessId: string,
    at: Date,
    change: Partial<typeof businesses.$inferInsert>,
  ): Promise<void> {
    await this.database.db
      .update(businesses)
      .set({ ...change, billingUpdatedAt: at })
      .where(
        and(
          eq(businesses.id, businessId),
          or(
            isNull(businesses.billingUpdatedAt),
            lte(businesses.billingUpdatedAt, at),
          ),
        ),
      );
  }

  private async business(id: string) {
    const [business] = await this.database.db
      .select()
      .from(businesses)
      .where(eq(businesses.id, id));
    if (!business) throw new NotFoundException();
    return business;
  }
}
