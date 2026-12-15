import { Global, Module } from '@nestjs/common';
import { PaymentsGateway } from './payments.gateway.js';
import { StripeGateway } from './stripe.gateway.js';

@Global()
@Module({
  providers: [{ provide: PaymentsGateway, useClass: StripeGateway }],
  exports: [PaymentsGateway],
})
export class PaymentsModule {}
