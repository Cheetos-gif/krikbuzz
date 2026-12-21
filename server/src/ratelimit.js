// Sliding-window rate limiter: at most `limit` hits in any rolling `windowMs`.
// (A fixed window would let 5 messages through at 9.9 s and 5 more at 10.1 s; this does not.)
// In memory, so it is per server copy. With two copies the same interface moves to Redis (planned).
export function createSlidingWindowLimiter({ limit, windowMs, now = Date.now, sweepMs = windowMs * 10 }) {
  const hits = new Map(); // key -> timestamps (ms), oldest first

  // Drop keys with no recent hits, so the map cannot grow forever over days of uptime.
  const sweep = () => {
    const t = now();
    for (const [key, list] of hits) if (list.every((ts) => t - ts >= windowMs)) hits.delete(key);
  };
  // Scheduled here, not by the caller, so it can never be forgotten. unref: never holds the process open.
  const timer = setInterval(sweep, sweepMs);
  timer.unref?.();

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
    sweep,
    get size() {
      return hits.size;
    },
    stop() {
      clearInterval(timer);
    },
  };
}
