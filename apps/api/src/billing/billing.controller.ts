import {
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { BillingView } from '@slotwise/shared';
import type { AuthedRequest } from '../auth/auth-request.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { SessionGuard } from '../auth/session.guard.js';
import { BillingService } from './billing.service.js';

// Order matters: SessionGuard sets the session that RolesGuard reads.
@Controller('billing')
@UseGuards(SessionGuard, RolesGuard)
@Roles('owner')
export class BillingController {
  constructor(private readonly billing: BillingService) {}

  /** `sessionId`: back from Stripe's checkout, so the plan is checked with Stripe. */
  @Get()
  view(
    @Req() req: AuthedRequest,
    @Query('sessionId') sessionId?: string,
  ): Promise<BillingView> {
    const id =
      sessionId && /^cs_[A-Za-z0-9_]+$/.test(sessionId) ? sessionId : undefined;
    return this.billing.view(req.auth, id);
  }

  @Post('checkout')
  @HttpCode(200)
  checkout(@Req() req: AuthedRequest): Promise<{ url: string }> {
    return this.billing.checkout(req.auth);
  }

  @Post('portal')
  @HttpCode(200)
  portal(@Req() req: AuthedRequest): Promise<{ url: string }> {
    return this.billing.portal(req.auth);
  }
}
