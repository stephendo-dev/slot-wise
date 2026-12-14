import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // The rate limits key on the client address. In production a request passes
  // two proxies: the Vercel rewrite (which sets X-Forwarded-For to the visitor)
  // and Render's load balancer (which appends Vercel's address). TRUST_PROXY_HOPS
  // is how many of them to trust: 2 on Render behind Vercel, 1 by default.
  app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS ?? 1));
  app.enableShutdownHooks();
  await app.listen(Number(process.env.PORT ?? 4000));
}
await bootstrap();
