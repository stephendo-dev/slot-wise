import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // The rate limits key on the client address. In production a request passes
  // two proxies: the Vercel rewrite (which sets X-Forwarded-For to the visitor)
  // and Render's load balancer (which appends Vercel's address). TRUST_PROXY_HOPS
  // is how many of them to trust: 2 on Render behind Vercel, 1 by default.
  app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS ?? 1));
  // Diagnostic, off by default: shows which forwarding headers reach the API,
  // to set TRUST_PROXY_HOPS for the real proxy chain. Logs addresses, so it is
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
