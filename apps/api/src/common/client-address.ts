import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';

/** Set by the web app's proxy (apps/web/src/proxy.ts) on every /api request. */
export const CLIENT_IP_HEADER = 'x-slotwise-client-ip';
export const PROXY_SECRET_HEADER = 'x-slotwise-proxy-secret';

const digest = (value: string) => createHash('sha256').update(value).digest();

function header(req: Request, name: string): string | undefined {
  const value = req.headers[name.toLowerCase()];
  return typeof value === 'string' && value !== '' ? value : undefined;
}

/**
 * The visitor's address, for the rate limits. In order:
 * 1. the address the web app's proxy forwards, but only with the shared
 *    PROXY_SECRET, so a client cannot choose its own address;
 * 2. the header named by CLIENT_ADDRESS_HEADER, set by the edge in front of
 *    the API (cf-connecting-ip on Render, which runs behind Cloudflare);
 * 3. Express's req.ip (TRUST_PROXY_HOPS), for local runs and tests.
 */
export function clientAddress(req: Request): string {
  const secret = process.env.PROXY_SECRET;
  const sent = header(req, PROXY_SECRET_HEADER);
  const forwarded = header(req, CLIENT_IP_HEADER);
  if (
    secret &&
    sent &&
    forwarded &&
    timingSafeEqual(digest(sent), digest(secret))
  ) {
    return forwarded;
  }
  const edgeHeader = process.env.CLIENT_ADDRESS_HEADER;
  const fromEdge = edgeHeader ? header(req, edgeHeader) : undefined;
  return fromEdge ?? req.ip ?? req.socket.remoteAddress ?? 'unknown';
}

/** The visitor's address as a route parameter (see clientAddress). */
export const ClientAddress = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext) =>
    clientAddress(ctx.switchToHttp().getRequest<Request>()),
);
