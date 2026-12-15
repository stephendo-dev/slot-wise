import { ServiceUnavailableException } from '@nestjs/common';

/** What SlotWise needs to know about a Stripe checkout session. */
export interface CheckoutState {
  id: string;
  mode: string;
  /** Stripe's `status`: open, complete or expired. */
  status: string | null;
  /** Stripe's `payment_status`: paid, unpaid or no_payment_required. */
  paymentStatus: string;
  metadata: Record<string, string>;
  customerId: string | null;
  subscriptionId: string | null;
}

export interface DepositCheckoutInput {
  bookingId: string;
  amountCents: number;
  /** The line the customer sees on Stripe's page. */
  name: string;
  description: string;
  customerEmail: string;
  expiresAt: Date;
  successUrl: string;
  cancelUrl: string;
}

export interface SubscriptionCheckoutInput {
  businessId: string;
  customerId: string | null;
  customerEmail: string;
  successUrl: string;
  cancelUrl: string;
}

/**
 * Every outgoing call to Stripe. The Stripe implementation is the only code
 * that talks to Stripe; tests bind a fake. Incoming webhooks are verified by
 * `verifyStripeEvent`, which runs for real in tests too.
 */
export abstract class PaymentsGateway {
  /** False when the API has no Stripe keys: the payment endpoints answer 503. */
  abstract readonly configured: boolean;
  abstract createDepositCheckout(
    input: DepositCheckoutInput,
  ): Promise<{ id: string; url: string }>;
  abstract createSubscriptionCheckout(
    input: SubscriptionCheckoutInput,
  ): Promise<{ id: string; url: string }>;
  abstract createPortal(
    customerId: string,
    returnUrl: string,
  ): Promise<{ url: string }>;
  abstract retrieveCheckout(id: string): Promise<CheckoutState>;
  /** Closes an open checkout session so it can no longer be paid. */
  abstract expireCheckout(id: string): Promise<void>;

  requireConfigured(): void {
    if (!this.configured) {
      throw new ServiceUnavailableException('Payments are not configured');
    }
  }
}

/** Where Stripe sends the customer back to: the web app. */
export const webUrl = () =>
  (process.env.WEB_URL ?? 'http://localhost:3000').replace(/\/+$/, '');
