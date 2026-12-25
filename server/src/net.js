// Small helpers for running behind a TLS-terminating proxy (Caddy on the VM) with the website on
// another origin (Vercel).

// The real client address. With no proxy, that is the socket's own address. With `hops` proxies in
// front of us, each one appends the address it saw to X-Forwarded-For, so the right answer is
// counted from the END of the list: anything a client wrote itself sits further left and is ignored.
//
// `header` (CLIENT_IP_HEADER, already lowercase) names a request header that a proxy in front of us always
// sets to the client address, for example a CDN's own header. When it is set AND the request carries a
// non-empty value, the FIRST comma-separated value, trimmed, is the address. A request without it (or with an
// empty one) falls back to the hops rule above, so turning the setting on never makes an address vanish.
// Only safe when EVERY request passes through a proxy that sets or overwrites that header: otherwise a client
// could write its own and pick which rate-limit bucket it lands in.
export function clientIp(req, hops = 0, header = '') {
  if (header) {
    const first = String(req.headers?.[header] ?? '').split(',')[0].trim();
    if (first) return first;
  }
  const direct = req.socket?.remoteAddress ?? 'unknown';
  if (!hops) return direct;
  const list = String(req.headers['x-forwarded-for'] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return list[list.length - hops] ?? direct;
}

// Express middleware: computes the client address ONCE per request with clientIp() and stores it as `req.ip`,
// so everything that reads req.ip (express-rate-limit, the per-address limiters in the routes) agrees with the
// WebSocket per-address cap, which calls clientIp() directly. When no header is configured it does nothing:
// Express keeps working out `req.ip` itself from `trust proxy`, exactly as before this setting existed.
export function useClientIpHeader({ header = '', hops = 0 } = {}) {
  if (!header) return (req, res, next) => next();
  return (req, res, next) => {
    // `ip` is a getter on Express's request prototype, so shadow it with a plain value on this request.
    Object.defineProperty(req, 'ip', { value: clientIp(req, hops, header), enumerable: true, configurable: true });
    next();
  };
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
