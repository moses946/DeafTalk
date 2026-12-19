/** Fixed-window, per-key rate limiter kept in memory. Good enough for a single small instance. */
export class RateLimiter {
  private hits = new Map<string, { start: number; count: number }>();

  constructor(
    private max: number,
    private windowMs: number,
    private now: () => number = Date.now,
  ) {}

  take(key: string): boolean {
    const t = this.now();
    const h = this.hits.get(key);
    if (!h || t - h.start >= this.windowMs) {
      this.hits.set(key, { start: t, count: 1 });
      if (this.hits.size > 10_000) this.prune(t);
      return true;
    }
    if (h.count >= this.max) return false;
    h.count++;
    return true;
  }

  private prune(t: number) {
    for (const [k, v] of this.hits) if (t - v.start >= this.windowMs) this.hits.delete(k);
  }
}
