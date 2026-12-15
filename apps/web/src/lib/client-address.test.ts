import { describe, expect, it } from 'vitest';
import { apiRequestHeaders } from './client-address';

describe('apiRequestHeaders', () => {
  it("forwards Vercel's visitor address with the secret", () => {
    const out = apiRequestHeaders(
      new Headers({ 'x-real-ip': '198.51.100.7', cookie: 'a=b' }),
      's3cret',
    );
    expect(out.get('x-slotwise-client-ip')).toBe('198.51.100.7');
    expect(out.get('x-slotwise-proxy-secret')).toBe('s3cret');
    expect(out.get('cookie')).toBe('a=b');
  });

  it('drops copies of the headers that the client sent', () => {
    const out = apiRequestHeaders(
      new Headers({
        'x-slotwise-client-ip': '203.0.113.9',
        'x-slotwise-proxy-secret': 'guess',
      }),
    );
    expect(out.has('x-slotwise-client-ip')).toBe(false);
    expect(out.has('x-slotwise-proxy-secret')).toBe(false);
  });

  it('falls back to the first x-forwarded-for entry', () => {
    const out = apiRequestHeaders(
      new Headers({ 'x-forwarded-for': '198.51.100.8, 10.0.0.1' }),
      's3cret',
    );
    expect(out.get('x-slotwise-client-ip')).toBe('198.51.100.8');
  });

  it('adds nothing without a secret', () => {
    const out = apiRequestHeaders(new Headers({ 'x-real-ip': '198.51.100.7' }));
    expect(out.has('x-slotwise-client-ip')).toBe(false);
  });
});
