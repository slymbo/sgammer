import { config } from './config';
/** Token-bucket rate limiter keyed by an arbitrary string (user id, IP, socket). */
export class RateLimiter {
  private buckets = new Map<string, { tokens: number; ts: number }>();
  constructor(private capacity: number, private refillPerSec: number) {
    setInterval(() => this.gc(), 60_000).unref();
  }
  take(key: string, cost = 1): boolean {
    const now = Date.now();
    const b = this.buckets.get(key) ?? { tokens: this.capacity, ts: now };
    b.tokens = Math.min(this.capacity, b.tokens + ((now - b.ts) / 1000) * this.refillPerSec);
    b.ts = now;
    const ok = b.tokens >= cost;
    if (ok) b.tokens -= cost;
    this.buckets.set(key, b);
    return ok;
  }
  private gc() {
    const cutoff = Date.now() - 10 * 60_000;
    for (const [k, b] of this.buckets) if (b.ts < cutoff) this.buckets.delete(k);
  }
}

export const limits = {
  trade: new RateLimiter(8, 4),     // burst 8, 4 trades/s sustained
  chat: new RateLimiter(5, 0.5),    // burst 5, 1 msg / 2s
  action: new RateLimiter(6, 1),
  http: new RateLimiter(config.isProd ? 60 : 20_000, config.isProd ? 10 : 2_000),
  // sign-in per IP: strict in production, relaxed in dev so load tests can sign in thousands of agents
  auth: new RateLimiter(config.authBurst, config.authPerSec),
};
