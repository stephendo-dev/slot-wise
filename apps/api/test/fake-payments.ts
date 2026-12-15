import Stripe from 'stripe';
import {
  PaymentsGateway,
  type CheckoutState,
  type DepositCheckoutInput,
  type SubscriptionCheckoutInput,
} from '../src/payments/payments.gateway.js';

/**
 * Stands in for Stripe in the API tests: records what SlotWise asked for and
 * keeps checkout sessions whose state a test sets.
 */
export class FakePayments extends PaymentsGateway {
  configured = true;
  failNext = false;
  readonly deposits: (DepositCheckoutInput & { id: string })[] = [];
  readonly subscriptions: (SubscriptionCheckoutInput & { id: string })[] = [];
  readonly expired: string[] = [];
  readonly sessions = new Map<string, CheckoutState>();
  private next = 0;

  private newId() {
    this.next += 1;
    return `cs_test_${Date.now()}_${this.next}`;
  }

  async createDepositCheckout(input: DepositCheckoutInput) {
    if (this.failNext) {
      this.failNext = false;
      throw new Error('Stripe is down');
    }
    const id = this.newId();
    this.deposits.push({ ...input, id });
    this.sessions.set(id, {
      id,
      mode: 'payment',
      status: 'open',
      paymentStatus: 'unpaid',
      metadata: { bookingId: input.bookingId },
      customerId: null,
      subscriptionId: null,
    });
    return { id, url: `https://checkout.stripe.test/${id}` };
  }

  async createSubscriptionCheckout(input: SubscriptionCheckoutInput) {
    const id = this.newId();
    this.subscriptions.push({ ...input, id });
    this.sessions.set(id, {
      id,
      mode: 'subscription',
      status: 'open',
      paymentStatus: 'unpaid',
      metadata: { businessId: input.businessId },
      customerId: input.customerId,
      subscriptionId: null,
    });
    return { id, url: `https://checkout.stripe.test/${id}` };
  }

  async createPortal(customerId: string, returnUrl: string) {
    return {
      url: `https://billing.stripe.test/${customerId}?return=${encodeURIComponent(returnUrl)}`,
    };
  }

  async retrieveCheckout(id: string) {
    const session = this.sessions.get(id);
    if (!session) throw new Error(`No such checkout session: ${id}`);
    return session;
  }

  async expireCheckout(id: string) {
    this.expired.push(id);
    const session = this.sessions.get(id);
    if (session) session.status = 'expired';
  }

  /** The customer paid on Stripe's page. */
  pay(id: string, extra: Partial<CheckoutState> = {}): CheckoutState {
    const session = { ...this.sessions.get(id)!, ...extra };
    session.status = 'complete';
    session.paymentStatus = 'paid';
    this.sessions.set(id, session);
    return session;
  }
}

export const WEBHOOK_SECRET = 'whsec_slotwise_test';

let eventCount = 0;

/** A Stripe event as Stripe would send it: JSON body and a signature header. */
export function signedEvent(
  type: string,
  object: Record<string, unknown>,
  options: { id?: string; created?: number; secret?: string } = {},
) {
  eventCount += 1;
  const payload = JSON.stringify({
    id: options.id ?? `evt_test_${Date.now()}_${eventCount}`,
    object: 'event',
    type,
    created: options.created ?? Math.floor(Date.now() / 1000),
    data: { object },
  });
  const signature = Stripe.webhooks.generateTestHeaderString({
    payload,
    secret: options.secret ?? WEBHOOK_SECRET,
  });
  return { payload, signature };
}

/** A checkout session object as it appears in a webhook. */
export function sessionObject(session: CheckoutState) {
  return {
    id: session.id,
    object: 'checkout.session',
    mode: session.mode,
    status: session.status,
    payment_status: session.paymentStatus,
    metadata: session.metadata,
    customer: session.customerId,
    subscription: session.subscriptionId,
  };
}
