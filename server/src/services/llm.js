// A tiny client for any OpenAI-compatible chat API (Groq, Gemini's compatibility endpoint, OpenRouter...).
// Only three settings differ between providers: base URL, key and model name.
export function createLlm({ baseUrl, apiKey, fetchImpl = fetch }) {
  const url = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;

  return {
    // Returns the model's text. Throws on timeout, a non-2xx answer, or an empty reply.
    async complete({ model, system, user, maxTokens = 200, temperature = 0, timeoutMs = 3000 }) {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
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
      if (!res.ok) throw new Error(`LLM request failed: HTTP ${res.status}`);
      const text = (await res.json())?.choices?.[0]?.message?.content;
      if (typeof text !== 'string' || !text.trim()) throw new Error('LLM returned an empty answer');
      return text.trim();
    },
  };
}
