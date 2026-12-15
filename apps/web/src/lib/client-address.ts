// The API keys its rate limits on the visitor's address. Behind Vercel and
// Cloudflare it cannot tell the visitor from the proxies, so the web app
// forwards the address Vercel saw, with a secret that proves the header came
// from here (apps/api/src/common/client-address.ts reads it).
export const CLIENT_IP_HEADER = 'x-slotwise-client-ip';
export const PROXY_SECRET_HEADER = 'x-slotwise-proxy-secret';

/**
 * The headers for an /api request: the incoming ones without any client-sent
 * copy of ours, then, when a secret is configured, the visitor's address
 * (x-real-ip, which Vercel sets; else the first x-forwarded-for entry) and the secret.
 */
export function apiRequestHeaders(incoming: Headers, secret?: string): Headers {
  const headers = new Headers(incoming);
  headers.delete(CLIENT_IP_HEADER);
  headers.delete(PROXY_SECRET_HEADER);
  const address =
    incoming.get('x-real-ip') ??
    incoming.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (secret && address) {
    headers.set(CLIENT_IP_HEADER, address);
    headers.set(PROXY_SECRET_HEADER, secret);
  }
  return headers;
}
