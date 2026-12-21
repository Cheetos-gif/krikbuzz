// Sliding-window rate limiter: at most `limit` hits in any rolling `windowMs`.
// (A fixed window would let 5 messages through at 9.9 s and 5 more at 10.1 s; this does not.)
// In memory, so it is per server copy. With two copies the same interface moves to Redis (planned).
export function createSlidingWindowLimiter({ limit, windowMs, now = Date.now }) {
  const hits = new Map(); // key -> timestamps (ms), oldest first

  return {
    // Records an attempt. Rejected attempts are not recorded, so waiting out the window always works.
    hit(key) {
      const t = now();
      const recent = (hits.get(key) ?? []).filter((ts) => t - ts < windowMs);
      if (recent.length >= limit) {
        hits.set(key, recent);
        return { allowed: false, retryAfterMs: recent[0] + windowMs - t };
      }
      recent.push(t);
      hits.set(key, recent);
      return { allowed: true, retryAfterMs: 0 };
    },
    // Drop keys with no recent hits so the map cannot grow forever.
    sweep() {
      const t = now();
      for (const [key, list] of hits) if (list.every((ts) => t - ts >= windowMs)) hits.delete(key);
    },
  };
}
