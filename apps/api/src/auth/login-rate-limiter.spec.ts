import { RateLimiter } from './login-rate-limiter.js';

describe('RateLimiter', () => {
  it('blocks a key after max hits inside the window, and not another key', () => {
    const limiter = new RateLimiter(3, 1000);
    for (let i = 0; i < 3; i++) limiter.record('a', 0);
    expect(limiter.isBlocked('a', 10)).toBe(true);
    expect(limiter.isBlocked('b', 10)).toBe(false);
  });

  it('lets the key in again after the window', () => {
    const limiter = new RateLimiter(1, 1000);
    limiter.record('a', 0);
    expect(limiter.isBlocked('a', 500)).toBe(true);
    expect(limiter.isBlocked('a', 1001)).toBe(false);
  });

  it('forgets a key on reset', () => {
    const limiter = new RateLimiter(1, 1000);
    limiter.record('a', 0);
    limiter.reset('a');
    expect(limiter.isBlocked('a', 1)).toBe(false);
  });
});
