// Small helpers for running behind a TLS-terminating proxy (Caddy on the VM) with the website on
// another origin (Vercel).

// The real client address. With no proxy, that is the socket's own address. With `hops` proxies in
// front of us, each one appends the address it saw to X-Forwarded-For, so the right answer is
// counted from the END of the list: anything a client wrote itself sits further left and is ignored.
export function clientIp(req, hops = 0) {
  const direct = req.socket?.remoteAddress ?? 'unknown';
  if (!hops) return direct;
  const list = String(req.headers['x-forwarded-for'] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return list[list.length - hops] ?? direct;
}

// CORS origins from config. An entry is an exact origin ("https://krikbuzz.vercel.app") or has a
// wildcard in the host ("https://*.vercel.app"), which also admits Vercel's per-branch preview URLs.
// The wildcard stands for ONE label of letters, digits and hyphens, so "https://evil.com/.vercel.app"
// and "https://a.b.vercel.app" do not match.
export function originMatcher(entries) {
  const exact = new Set();
  const patterns = [];
  for (const entry of entries) {
    if (!entry.includes('*')) {
      exact.add(entry);
      continue;
    }
    const escaped = entry.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace('*', '[a-z0-9-]+');
    patterns.push(new RegExp(`^${escaped}$`, 'i'));
  }
  return (origin) => exact.has(origin) || patterns.some((re) => re.test(origin));
}
