import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LlmError, createLlm, parseDurationMs, retryAfterMs } from '../src/services/llm.js';

const reply = (status, headers = {}, body = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (name) => headers[name.toLowerCase()] ?? null },
  json: async () => body,
});
const llmReplying = (res) => createLlm({ baseUrl: 'https://llm.example.test/v1', apiKey: 'k', fetchImpl: async () => res });

describe('parseDurationMs: the reset times Groq writes, such as 18h14m24s', () => {
  it('reads seconds, minutes, hours, days and milliseconds, alone or together', () => {
    assert.equal(parseDurationMs('1.177s'), 1177);
    assert.equal(parseDurationMs('2m59.56s'), 179_560);
    assert.equal(parseDurationMs('18h14m24s'), (18 * 3600 + 14 * 60 + 24) * 1000);
    assert.equal(parseDurationMs('1d2h'), 26 * 3600 * 1000);
    assert.equal(parseDurationMs('250ms'), 250);
    assert.equal(parseDurationMs('7.66s'), 7660);
  });
  it('returns null for anything it does not understand', () => {
    for (const bad of [null, undefined, '', 'soon', 'abc12', '12']) assert.equal(parseDurationMs(bad), null, String(bad));
  });
});

describe('retryAfterMs: how long to leave a rate-limited model alone', () => {
  const headers = (h) => ({ get: (n) => h[n.toLowerCase()] ?? null });
  it('prefers the Retry-After header (seconds)', () => {
    assert.equal(retryAfterMs(headers({ 'retry-after': '37', 'x-ratelimit-reset-requests': '18h14m24s' })), 37_000);
  });
  it('accepts a date in Retry-After', () => {
    const at = new Date(Date.now() + 90_000).toUTCString();
    const ms = retryAfterMs(headers({ 'retry-after': at }));
    assert.ok(ms > 80_000 && ms <= 91_000, String(ms));
  });
  it('without Retry-After, uses the longer of the two reset headers', () => {
    assert.equal(retryAfterMs(headers({ 'x-ratelimit-reset-requests': '18h14m24s', 'x-ratelimit-reset-tokens': '1.2s' })), (18 * 3600 + 14 * 60 + 24) * 1000);
  });
  it('with nothing to go on, waits 5 minutes rather than hammering the model', () => {
    assert.equal(retryAfterMs(headers({})), 300_000);
    assert.equal(retryAfterMs(undefined), 300_000);
  });
  it('never waits longer than a day, even if a header says so', () => {
    assert.equal(retryAfterMs(headers({ 'retry-after': '999999999' })), 86_400_000);
  });
});

describe('createLlm', () => {
  it('a 429 becomes an LlmError that carries the status and the reset time', async () => {
    const llm = llmReplying(reply(429, { 'retry-after': '120' }));
    await assert.rejects(llm.complete({ model: 'm', user: 'hi' }), (err) => {
      assert.ok(err instanceof LlmError);
      assert.equal(err.status, 429);
      assert.equal(err.retryAfterMs, 120_000);
      assert.match(err.message, /HTTP 429/);
      return true;
    });
  });

  it('copes with a reply that has no headers at all (older stand-ins)', async () => {
    const llm = createLlm({ baseUrl: 'https://x', apiKey: 'k', fetchImpl: async () => ({ ok: false, status: 503 }) });
    await assert.rejects(llm.complete({ model: 'm', user: 'hi' }), (err) => err.status === 503 && /HTTP 503/.test(err.message));
  });

  it('sends extra body fields only when asked, and never lets them override the model', async () => {
    let sent;
    const llm = createLlm({
      baseUrl: 'https://x/v1',
      apiKey: 'k',
      fetchImpl: async (url, init) => {
        sent = JSON.parse(init.body);
        return reply(200, {}, { choices: [{ message: { content: ' ok ' } }] });
      },
    });
    assert.equal(await llm.complete({ model: 'real', user: 'hi', extra: { reasoning_effort: 'low', model: 'hijack' } }), 'ok');
    assert.equal(sent.reasoning_effort, 'low');
    assert.equal(sent.model, 'real');
    await llm.complete({ model: 'real', user: 'hi' });
    assert.equal('reasoning_effort' in sent, false);
  });

  it('still throws on an empty answer', async () => {
    const llm = llmReplying(reply(200, {}, { choices: [{ message: { content: '  ' } }] }));
    await assert.rejects(llm.complete({ model: 'm', user: 'hi' }), /empty answer/);
  });
});
