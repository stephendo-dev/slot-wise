import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import Stripe from 'stripe';
import {
  PaymentsGateway,
  type CheckoutState,
  type DepositCheckoutInput,
  type SubscriptionCheckoutInput,
} from './payments.gateway.js';

const idOf = (value: string | { id: string } | null | undefined) =>
  value == null ? null : typeof value === 'string' ? value : value.id;

export function toCheckoutState(
  session: Stripe.Checkout.Session,
): CheckoutState {
  return {
    id: session.id,
    mode: session.mode,
    status: session.status,
    paymentStatus: session.payment_status,
    metadata: session.metadata ?? {},
    customerId: idOf(session.customer),
    subscriptionId: idOf(session.subscription),
  };
}

@Injectable()
export class StripeGateway extends PaymentsGateway {
  private readonly stripe: Stripe | null;
  private readonly proPriceId = process.env.STRIPE_PRO_PRICE_ID ?? '';

  constructor() {
    super();
    const key = process.env.STRIPE_SECRET_KEY;
    // Pinned to the API version this code was written against.
    this.stripe = key
      ? new Stripe(key, { apiVersion: '2026-11-18.endive' })
      : null;
  }

  get configured(): boolean {
    return this.stripe !== null;
  }

  private get client(): Stripe {
    this.requireConfigured();
    return this.stripe!;
  }

  async createDepositCheckout(input: DepositCheckoutInput) {
    const session = await this.client.checkout.sessions.create({
      mode: 'payment',
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: 'usd',
            unit_amount: input.amountCents,
            product_data: { name: input.name, description: input.description },
          },
        },
      ],
      customer_email: input.customerEmail,
      expires_at: Math.floor(input.expiresAt.getTime() / 1000),
      metadata: { bookingId: input.bookingId },
      payment_intent_data: { metadata: { bookingId: input.bookingId } },
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
    });
    return { id: session.id, url: session.url! };
  }

  async createSubscriptionCheckout(input: SubscriptionCheckoutInput) {
    if (!this.proPriceId) {
      throw new ServiceUnavailableException('The Pro plan is not configured');
    }
    const session = await this.client.checkout.sessions.create({
      mode: 'subscription',
      line_items: [{ price: this.proPriceId, quantity: 1 }],
      ...(input.customerId
        ? { customer: input.customerId }
        : { customer_email: input.customerEmail }),
      client_reference_id: input.businessId,
      metadata: { businessId: input.businessId },
      subscription_data: { metadata: { businessId: input.businessId } },
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
    });
    return { id: session.id, url: session.url! };
  }

  async createPortal(customerId: string, returnUrl: string) {
    const session = await this.client.billingPortal.sessions.create({
      customer: customerId,
      return_url: returnUrl,
    });
    return { url: session.url };
  }

  async retrieveCheckout(id: string) {
    return toCheckoutState(await this.client.checkout.sessions.retrieve(id));
  }

  async expireCheckout(id: string) {
    await this.client.checkout.sessions.expire(id);
  }
}
