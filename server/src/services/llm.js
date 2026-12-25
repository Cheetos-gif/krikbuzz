// A tiny client for any OpenAI-compatible chat API (Groq, Gemini's compatibility endpoint, OpenRouter...).
// Only three settings differ between providers: base URL, key and model name.

// A failed request. `status` is the HTTP status; for a 429 ("too many requests") `retryAfterMs` says how long the
// provider asked us to wait, so a caller can leave that model alone until its limit resets.
export class LlmError extends Error {
  constructor(message, { status = null, retryAfterMs = null } = {}) {
    super(message);
    this.name = 'LlmError';
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

const UNIT_MS = { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1000, ms: 1 };
const DEFAULT_WAIT_MS = 300_000; // nothing to go on: wait 5 minutes instead of hammering a limited model
const MAX_WAIT_MS = 86_400_000; // never longer than a day, whatever a header says

// "18h14m24s", "2m59.56s", "1.177s", "250ms" -> milliseconds. null when it is not that shape.
export function parseDurationMs(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const parts = [...text.trim().matchAll(/(\d+(?:\.\d+)?)(ms|d|h|m|s)/g)];
  if (parts.length === 0 || parts.map((p) => p[0]).join('') !== text.trim()) return null;
  return Math.round(parts.reduce((sum, [, n, unit]) => sum + Number(n) * UNIT_MS[unit], 0));
}

// How long to leave a rate-limited model alone: the Retry-After header (seconds, or a date), else the later of
// the provider's two reset times, else 5 minutes. Never more than a day.
export function retryAfterMs(headers) {
  const get = (name) => headers?.get?.(name) ?? null;
  let ms = null;
  const retry = get('retry-after');
  if (retry !== null) {
    const seconds = Number(retry);
    ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retry) - Date.now();
    if (!Number.isFinite(ms)) ms = null;
  }
  if (ms === null) {
    const resets = [get('x-ratelimit-reset-requests'), get('x-ratelimit-reset-tokens')].map(parseDurationMs).filter((v) => v !== null);
    if (resets.length) ms = Math.max(...resets);
  }
  return Math.min(MAX_WAIT_MS, Math.max(0, ms ?? DEFAULT_WAIT_MS));
}

export function createLlm({ baseUrl, apiKey, fetchImpl = fetch }) {
  const url = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;

  return {
    // Returns the model's text. Throws on timeout, a non-2xx answer (an LlmError), or an empty reply.
    // `extra` adds fields to the request body (for example reasoning_effort); it can never replace the model.
    async complete({ model, system, user, maxTokens = 200, temperature = 0, timeoutMs = 3000, extra = {} }) {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          ...extra,
          model,
          temperature,
          max_tokens: maxTokens,
          messages: [
            ...(system ? [{ role: 'system', content: system }] : []),
            { role: 'user', content: user },
          ],
        }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        throw new LlmError(`LLM request failed: HTTP ${res.status}`, {
          status: res.status,
          retryAfterMs: res.status === 429 ? retryAfterMs(res.headers) : null,
        });
      }
      const text = (await res.json())?.choices?.[0]?.message?.content;
      if (typeof text !== 'string' || !text.trim()) throw new LlmError('LLM returned an empty answer', { status: res.status });
      return text.trim();
    },
  };
}
