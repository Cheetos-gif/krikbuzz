// Every knob the server reads, in one place, with safe defaults for local development.
const WEAK_SECRETS = new Set(['change-me', 'changeme', 'secret', 'password', 'test', 'dev']);

export function loadConfig(env = process.env) {
  const secret = env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET is not set (see .env.example for how to generate one)');
  // A guessable signing key means anyone can mint a token for any user, including an admin.
  // Also refuse anything that still looks like a sample value ("CHANGE-ME-...", "...placeholder..."): copying an
  // example file without editing it must stop the server, not run it with a key that is public.
  const looksLikeAnExample = /change-?me|placeholder|replace-?me|example|your-secret/i.test(secret);
  if (env.NODE_ENV === 'production' && (secret.length < 32 || WEAK_SECRETS.has(secret.toLowerCase()) || looksLikeAnExample)) {
    throw new Error('JWT_SECRET is too weak: use at least 32 random characters (see .env.example)');
  }

  return {
    jwtSecret: secret,
    // Emails (comma separated) that become admins when they sign up. Never taken from a request.
    adminEmails: (env.ADMIN_EMAILS ?? '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
    // Number of proxies in front of us. 1 behind a PaaS load balancer, so rate limits see the real
    // client address instead of lumping every fan together under the balancer's IP.
    trustProxy: Number(env.TRUST_PROXY ?? 0),
    // Optional: name of a request header that a proxy in front of us ALWAYS sets to the client address (for
    // example a CDN's own header). When set, the address is the first comma-separated value of that header;
    // a request without it falls back to TRUST_PROXY. Empty = off. Lowercase because Node lowercases header names.
    clientIpHeader: (env.CLIENT_IP_HEADER ?? '').trim().toLowerCase(),
    // Folder holding the built website (the client's `dist`). When it has an index.html the server also serves the
    // site, so one address covers the page, /api and /ws. Empty = API only (the website is hosted elsewhere).
    webDir: (env.WEB_DIR ?? '').trim(),
    // Judges run 50 clients that each sign up AND log in, which is 100 calls in one burst, and
    // behind a load balancer they all share one address. 300 leaves room without inviting abuse.
    authRateMax: Number(env.AUTH_RATE_MAX ?? 300), // signup/login attempts per minute per address
    publicRateMax: Number(env.PUBLIC_RATE_MAX ?? 600), // reads per minute per address
    // Browser origins allowed to call the API. Empty = same-origin only (production serves the
    // built client from this process). Vite's dev server needs an entry here.
    corsOrigins: (env.CORS_ORIGINS ?? 'http://localhost:5173')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    // 50 judge clients share one address, plus reconnect overlap, so this must sit well above 50.
    maxWsPerIp: Number(env.MAX_WS_PER_IP ?? 200),
    // Free AI tiers allow about 100 requests a day PER MODEL. These daily caps share that allowance by
    // priority: fans asking questions first, then chat moderation, then summaries, then commentary.
    commentaryPerMinute: Number(env.COMMENTARY_LLM_PER_MIN ?? 20), // AI commentary calls per minute
    commentaryPerDay: Number(env.COMMENTARY_LLM_PER_DAY ?? 20),
    summaryPerDay: Number(env.SUMMARY_LLM_PER_DAY ?? 10),
    moderationPerDay: Number(env.MODERATION_LLM_PER_DAY ?? 25),
    askPerDay: Number(env.ASK_LLM_PER_DAY ?? 35),
    moderationPerMinute: Number(env.MODERATION_LLM_PER_MIN ?? 10), // AI moderation calls per minute
    askPerMinute: Number(env.ASK_LLM_PER_MIN ?? 10), // AI Ask calls per minute (all fans together)
    // Any OpenAI-compatible provider. Without an API key the app runs on its non-AI fallbacks.
    llm: env.LLM_API_KEY
      ? {
          baseUrl: env.LLM_BASE_URL ?? 'https://api.groq.com/openai/v1',
          apiKey: env.LLM_API_KEY,
          fastModel: env.LLM_MODEL_FAST ?? 'qwen/qwen3.8-27b',
          smartModel: env.LLM_MODEL_SMART ?? 'qwen/qwen3.8-27b',
        }
      : null,
  };
}
