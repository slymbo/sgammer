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
  // burst, then sustained per second — all from environment variables (config.ts)
  trade: new RateLimiter(config.tradeBurst, config.tradePerSec),
  chat: new RateLimiter(config.chatBurst, config.chatPerSec),
  action: new RateLimiter(config.actionBurst, config.actionPerSec),
  http: new RateLimiter(config.httpBurst, config.httpPerSec),
  // sign-in per IP: strict in production, relaxed in dev so load tests can sign in thousands of agents
  auth: new RateLimiter(config.authBurst, config.authPerSec),
};
