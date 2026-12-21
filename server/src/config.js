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
    commentaryPerMinute: Number(env.COMMENTARY_LLM_PER_MIN ?? 20), // AI commentary calls per minute (free-tier budget)
    // Any OpenAI-compatible provider. Without an API key the app runs on its non-AI fallbacks.
    llm: env.LLM_API_KEY
      ? {
          baseUrl: env.LLM_BASE_URL ?? 'https://api.groq.com/openai/v1',
          apiKey: env.LLM_API_KEY,
          fastModel: env.LLM_MODEL_FAST ?? 'llama-3.1-8b-instant',
          smartModel: env.LLM_MODEL_SMART ?? 'llama-3.3-70b-versatile',
        }
      : null,
  };
}
