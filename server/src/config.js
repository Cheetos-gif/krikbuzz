export function loadConfig(env = process.env) {
  if (!env.JWT_SECRET) throw new Error('JWT_SECRET is not set (see .env.example)');
  return {
    jwtSecret: env.JWT_SECRET,
    // Emails (comma separated) that become admins when they sign up. Never taken from a request.
    adminEmails: (env.ADMIN_EMAILS ?? '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
    // Set TRUST_PROXY=1 behind a load balancer so rate limits see the real client address.
    trustProxy: Number(env.TRUST_PROXY ?? 0),
    authRateMax: Number(env.AUTH_RATE_MAX ?? 20), // signup/login attempts per minute per address
  };
}
