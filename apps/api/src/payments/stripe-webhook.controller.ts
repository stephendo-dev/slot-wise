import {
  Controller,
  Headers,
  HttpCode,
  Post,
  Req,
  type RawBodyRequest,
} from '@nestjs/common';
import type { Request } from 'express';
import type Stripe from 'stripe';
import { eq } from 'drizzle-orm';
import { BillingService } from '../billing/billing.service.js';
import { DepositsService } from '../booking/deposits.service.js';
import { DatabaseService } from '../db/database.service.js';
import { stripeEvents } from '../db/schema.js';
import { toCheckoutState } from './stripe.gateway.js';
import { verifyStripeEvent } from './stripe-webhook.js';

const idOf = (value: string | { id: string }) =>
  typeof value === 'string' ? value : value.id;

// Stripe calls this at the API's own URL, not through the web app's proxy.
@Controller('stripe')
export class StripeWebhookController {
  constructor(
    private readonly database: DatabaseService,
    private readonly deposits: DepositsService,
    private readonly billing: BillingService,
  ) {}

  @Post('webhook')
  @HttpCode(200)
  async webhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('stripe-signature') signature?: string,
  ): Promise<{ received: true }> {
    const event = verifyStripeEvent(req.rawBody, signature);

    // Stripe may deliver an event more than once: the first one wins.
    const inserted = await this.database.db
      .insert(stripeEvents)
      .values({ id: event.id, type: event.type })
      .onConflictDoNothing()
      .returning({ id: stripeEvents.id });
    if (inserted.length === 0) return { received: true };

    try {
      await this.handle(event);
    } catch (error) {
      // Let Stripe's retry handle the event again.
      await this.database.db
        .delete(stripeEvents)
        .where(eq(stripeEvents.id, event.id));
      throw error;
    }
    return { received: true };
  }

  private async handle(event: Stripe.Event): Promise<void> {
    const at = new Date(event.created * 1000);
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded': {
        const checkout = toCheckoutState(event.data.object);
        if (checkout.mode === 'payment') {
          if (checkout.paymentStatus === 'paid') {
            await this.deposits.confirm(checkout.id);
          }
        } else {
          await this.billing.applyCheckout(checkout, at);
        }
        return;
      }
      case 'checkout.session.expired':
        if (event.data.object.mode === 'payment') {
          await this.deposits.expire(event.data.object.id);
        }
        return;
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted': {
        const subscription = event.data.object;
        await this.billing.applySubscription(
          {
            id: subscription.id,
            status: subscription.status,
            customerId: idOf(subscription.customer),
            businessId: subscription.metadata?.businessId,
          },
          at,
        );
        return;
      }
      default:
        return;
    }
  }
}
