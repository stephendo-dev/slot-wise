import type { Request } from 'express';
import { clientAddress } from './client-address.js';

const req = (headers: Record<string, string>, ip = '10.0.0.1') =>
  ({ headers, ip, socket: { remoteAddress: '::1' } }) as unknown as Request;

describe('clientAddress', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it("uses the web proxy's address when the shared secret matches", () => {
    process.env.PROXY_SECRET = 's3cret';
    process.env.CLIENT_ADDRESS_HEADER = 'cf-connecting-ip';
    const r = req({
      'x-slotwise-client-ip': '198.51.100.7',
      'x-slotwise-proxy-secret': 's3cret',
      'cf-connecting-ip': '203.0.113.1',
    });
    expect(clientAddress(r)).toBe('198.51.100.7');
  });

  it('ignores a forwarded address with a wrong or missing secret', () => {
    process.env.PROXY_SECRET = 's3cret';
    process.env.CLIENT_ADDRESS_HEADER = 'cf-connecting-ip';
    const forged = {
      'x-slotwise-client-ip': '198.51.100.7',
      'cf-connecting-ip': '203.0.113.1',
    };
    expect(clientAddress(req(forged))).toBe('203.0.113.1');
    expect(
      clientAddress(req({ ...forged, 'x-slotwise-proxy-secret': 'guess' })),
    ).toBe('203.0.113.1');
  });

  it('ignores the forwarded address when no secret is configured', () => {
    delete process.env.PROXY_SECRET;
    delete process.env.CLIENT_ADDRESS_HEADER;
    const r = req({
      'x-slotwise-client-ip': '198.51.100.7',
      'x-slotwise-proxy-secret': '',
    });
    expect(clientAddress(r)).toBe('10.0.0.1');
  });

  it("falls back to Express's req.ip without an edge header", () => {
    delete process.env.PROXY_SECRET;
    process.env.CLIENT_ADDRESS_HEADER = 'cf-connecting-ip';
    expect(clientAddress(req({}))).toBe('10.0.0.1');
  });
});
