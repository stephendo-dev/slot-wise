import { Injectable } from '@nestjs/common';

interface Hits {
  count: number;
  firstAt: number;
}

// Counts hits per key in a fixed window, in memory. A restart or a second
// instance resets it, which is acceptable for one small free instance.
export class RateLimiter {
  private readonly hits = new Map<string, Hits>();

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  isBlocked(key: string, now = Date.now()): boolean {
    const entry = this.hits.get(key);
    if (!entry) return false;
    if (now - entry.firstAt > this.windowMs) {
      this.hits.delete(key);
      return false;
    }
    return entry.count >= this.max;
  }

  record(key: string, now = Date.now()): void {
    const entry = this.hits.get(key);
    if (!entry || now - entry.firstAt > this.windowMs) {
      if (this.hits.size >= 10_000) this.sweep(now);
      this.hits.set(key, { count: 1, firstAt: now });
      return;
    }
    entry.count += 1;
  }

  reset(key: string): void {
    this.hits.delete(key);
  }

  /** Drops expired keys, so many one-off addresses cannot grow the map without end. */
  private sweep(now: number): void {
    for (const [key, entry] of this.hits) {
      if (now - entry.firstAt > this.windowMs) this.hits.delete(key);
    }
  }
}

/** Failed logins per (client address, email): 5 in 15 minutes. */
@Injectable()
export class LoginRateLimiter extends RateLimiter {
  constructor() {
    super(5, 15 * 60 * 1000);
  }
}

/** "Try as business owner" per client address: 20 in 15 minutes. */
@Injectable()
export class DemoLoginLimiter extends RateLimiter {
  constructor() {
    super(20, 15 * 60 * 1000);
  }
}
