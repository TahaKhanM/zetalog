/** Process-local sliding window. The shared database limit covers other instances. */
export interface RateLimiterConfig {
  /** Max accepted hits per key inside any sliding window. */
  readonly limit: number;
  /** Window length in milliseconds. */
  readonly windowMs: number;
  /** Hard cap on attacker-controlled keys retained in this process. */
  readonly maxKeys?: number;
}

/** A keyed sliding-window limiter. */
export interface RateLimiter {
  /**
   * Record an attempt for `key` at `nowMs`. Returns true when the attempt is
   * allowed (and consumes a slot); false when the key is over the limit —
   * blocked attempts consume nothing, so an attacker cannot extend the lockout.
   */
  check(key: string, nowMs: number): boolean;
}

/** Create an independent limiter (one per route concern). */
export function createRateLimiter(config: RateLimiterConfig): RateLimiter {
  const maxKeys = config.maxKeys ?? 10_000;
  if (!Number.isSafeInteger(maxKeys) || maxKeys < 1)
    throw new Error('RateLimiterConfig.maxKeys must be a positive integer.');
  // Reinserting a key keeps the least recently used entry first, even on ties.
  const hits = new Map<string, number[]>();
  return {
    check(key, nowMs) {
      const cutoff = nowMs - config.windowMs;
      const recent = hits.get(key)?.filter((at) => at > cutoff) ?? [];
      hits.delete(key);
      if (hits.size >= maxKeys) {
        const oldest = hits.keys().next();
        if (!oldest.done) hits.delete(oldest.value);
      }
      hits.set(key, recent);
      if (recent.length >= config.limit) return false;
      recent.push(nowMs);
      return true;
    },
  };
}
