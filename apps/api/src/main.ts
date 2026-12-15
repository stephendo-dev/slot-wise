import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module.js';
import { clientAddress } from './common/client-address.js';

async function bootstrap() {
  // rawBody: the Stripe webhook is verified on the bytes Stripe signed.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
  });
  // The last fallback for the client address (src/common/client-address.ts):
  // how many proxies to trust for req.ip. Local runs and tests use the default.
  app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS ?? 1));
  // Diagnostic, off by default: shows which forwarding headers reach the API,
  // and the address the rate limits use. Logs addresses, so it is
  // switched on only for a check and off again after.
  if (process.env.LOG_CLIENT_ADDRESS === '1') {
    app.use((req: Request, _res: Response, next: NextFunction) => {
      if (req.path === '/demo/login') {
        console.log(
          JSON.stringify({
            clientAddress: {
              ip: req.ip,
              socket: req.socket.remoteAddress,
              xForwardedFor: req.headers['x-forwarded-for'],
              trueClientIp: req.headers['true-client-ip'],
              cfConnectingIp: req.headers['cf-connecting-ip'],
              xRealIp: req.headers['x-real-ip'],
              fromWebProxy: req.headers['x-slotwise-client-ip'],
              derived: clientAddress(req),
            },
          }),
        );
      }
      next();
    });
  }
  app.enableShutdownHooks();
  await app.listen(Number(process.env.PORT ?? 4000));
}
await bootstrap();
