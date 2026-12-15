import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import Stripe from 'stripe';

/**
 * Turns a webhook request into a Stripe event, after checking its signature
 * against the raw body with STRIPE_WEBHOOK_SECRET. Throws 400 when the
 * signature does not verify, 503 when no secret is set.
 */
export function verifyStripeEvent(
  rawBody: Buffer | undefined,
  signature: string | undefined,
): Stripe.Event {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    throw new ServiceUnavailableException('Payments are not configured');
  }
  if (!rawBody || !signature) {
    throw new BadRequestException('Missing Stripe signature');
  }
  try {
    return Stripe.webhooks.constructEvent(rawBody, signature, secret);
  } catch {
    throw new BadRequestException('Invalid Stripe signature');
  }
}
