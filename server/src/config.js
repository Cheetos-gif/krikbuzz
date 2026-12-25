// Every knob the server reads, in one place, with safe defaults for local development.
const WEAK_SECRETS = new Set(['change-me', 'changeme', 'secret', 'password', 'test', 'dev']);

// ---- AI commentary settings ---------------------------------------------------------------------------------
// An empty value counts as "not set". (A blank line such as COMMENTARY_LLM_PER_DAY= in a .env file reaches the server
// as an empty string, and Number('') is 0, which would silently switch the AI off.)
const blank = (v) => v === undefined || v === null || String(v).trim() === '';
const DEFAULT_MODELS = ['openai/gpt-oss-20b', 'openai/gpt-oss-120b'];
// The limits that suit each mode. "over" makes one call per finished over (about 4 a minute at the real ball rate).
// "ball" makes one call per ball (about 24 a minute), which only a paid plan can sustain. Daily numbers are PER MODEL:
// "over" stays just under the free tier's 100 a day; "ball" assumes a paid plan, so set COMMENTARY_LLM_PER_DAY to yours.
const MODE_DEFAULTS = { over: { perMinute: 10, perDay: 90 }, ball: { perMinute: 40, perDay: 2000 } };

function commentarySettings(env) {
  const warnings = [];

  let mode = blank(env.COMMENTARY_MODE) ? 'over' : String(env.COMMENTARY_MODE).trim().toLowerCase();
  if (!(mode in MODE_DEFAULTS)) {
    warnings.push(`COMMENTARY_MODE="${String(env.COMMENTARY_MODE).trim()}" is not "over" or "ball", so "over" is used`);
    mode = 'over';
  }

  const limit = (name, fallback) => {
    if (blank(env[name])) return fallback;
    const n = Number(env[name]);
    if (Number.isInteger(n) && n >= 0) return n;
    warnings.push(`${name}="${String(env[name]).trim()}" is not a whole number, so ${fallback} is used`);
    return fallback;
  };

  // Commentary has its own models. It must never share one with Ask, moderation or the summaries: those depend on
  // that model's daily allowance, and commentary would drain it. A shared model is dropped from the chain.
  const askModels = new Set([
    blank(env.LLM_MODEL_FAST) ? 'qwen/qwen3.8-27b' : String(env.LLM_MODEL_FAST).trim(),
    blank(env.LLM_MODEL_SMART) ? 'qwen/qwen3.8-27b' : String(env.LLM_MODEL_SMART).trim(),
  ]);
  const wanted = [
    blank(env.LLM_MODEL_COMMENTARY) ? DEFAULT_MODELS[0] : String(env.LLM_MODEL_COMMENTARY).trim(),
    blank(env.LLM_MODEL_COMMENTARY_FALLBACK) ? DEFAULT_MODELS[1] : String(env.LLM_MODEL_COMMENTARY_FALLBACK).trim(),
  ];
  const models = [];
  for (const model of wanted) {
    if (askModels.has(model)) {
      warnings.push(`commentary model ${model} is also used for Ask, moderation or summaries, so commentary will not use it`);
    } else if (!models.includes(model)) {
      models.push(model);
    }
  }

  return {
    mode,
    models,
    perMinute: limit('COMMENTARY_LLM_PER_MIN', MODE_DEFAULTS[mode].perMinute),
    perDay: limit('COMMENTARY_LLM_PER_DAY', MODE_DEFAULTS[mode].perDay),
    warnings,
  };
}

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

  const commentary = commentarySettings(env);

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
    // Free AI tiers allow about 100 requests a day PER MODEL. Ask, moderation and summaries share the models below
    // (LLM_MODEL_FAST / LLM_MODEL_SMART). Commentary has its OWN models, so it can never use that allowance up.
    commentaryMode: commentary.mode,
    commentaryModels: commentary.models, // tried in this order; a model that answers 429 is left alone until it resets
    commentaryPerMinute: commentary.perMinute, // AI calls per minute, PER MODEL
    commentaryPerDay: commentary.perDay, // AI calls per day, PER MODEL
    warnings: commentary.warnings, // things the server logs at start-up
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
