import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadConfig } from '../src/config.js';

const good = 'k3Jf9sLw2QzVb7NxT0pRh5YdUe8AaGmC1oIuXq4Zs6W';
const prod = (secret) => () => loadConfig({ NODE_ENV: 'production', JWT_SECRET: secret });

describe('the signing secret in production', () => {
  it('accepts a long random secret', () => {
    assert.equal(prod(good)().jwtSecret, good);
  });

  it('refuses a missing secret, in any mode', () => {
    assert.throws(() => loadConfig({}), /JWT_SECRET is not set/);
    assert.throws(() => loadConfig({ NODE_ENV: 'production' }), /JWT_SECRET is not set/);
  });

  it('refuses a short one', () => {
    assert.throws(prod('short-but-unique-123'), /too weak/);
  });

  it('refuses well-known weak values', () => {
    for (const weak of ['change-me', 'changeme', 'secret', 'password']) assert.throws(prod(weak), /too weak/, weak);
  });

  it('refuses a LONG value that is still a sample, such as the one in the example Kubernetes Secret', () => {
    for (const sample of [
      'CHANGE-ME-fake-placeholder-use-48-random-characters-here',
      'please-replace-me-with-a-random-value-of-48-chars',
      'this-is-an-example-secret-value-do-not-use-it-ok',
      'your-secret-goes-here-your-secret-goes-here-123',
    ]) {
      assert.throws(prod(sample), /too weak/, sample);
    }
  });

  it('does not nag in development, where a simple secret is fine', () => {
    assert.equal(loadConfig({ JWT_SECRET: 'dev' }).jwtSecret, 'dev');
    assert.equal(loadConfig({ NODE_ENV: 'development', JWT_SECRET: 'change-me' }).jwtSecret, 'change-me');
  });
});

describe('CLIENT_IP_HEADER', () => {
  const load = (value) => loadConfig({ JWT_SECRET: good, ...(value === undefined ? {} : { CLIENT_IP_HEADER: value }) });

  it('is empty (off) by default, and when set to nothing', () => {
    assert.equal(load().clientIpHeader, '');
    assert.equal(load('').clientIpHeader, '');
    assert.equal(load('   ').clientIpHeader, '');
  });

  it('is trimmed and lowercased, because Node lowercases header names', () => {
    assert.equal(load('  X-Client-IP ').clientIpHeader, 'x-client-ip');
  });
});

describe('AI commentary settings', () => {
  const load = (env = {}) => loadConfig({ JWT_SECRET: good, LLM_API_KEY: 'test-key', ...env });

  it('defaults: the "over" mode, the two commentary models, and limits that suit that mode', () => {
    const c = load();
    assert.equal(c.commentaryMode, 'over');
    assert.deepEqual(c.commentaryModels, ['openai/gpt-oss-20b', 'openai/gpt-oss-120b']);
    assert.equal(c.commentaryPerMinute, 10);
    assert.equal(c.commentaryPerDay, 90); // just under the free tier's 100 a day for one model
    assert.deepEqual(c.warnings, []);
  });

  it('the "ball" mode has bigger defaults, because it makes a call for every ball', () => {
    const c = load({ COMMENTARY_MODE: 'ball' });
    assert.equal(c.commentaryMode, 'ball');
    assert.equal(c.commentaryPerMinute, 40);
    assert.equal(c.commentaryPerDay, 2000);
  });

  it('reads the mode without caring about case or spaces', () => {
    assert.equal(load({ COMMENTARY_MODE: '  BALL ' }).commentaryMode, 'ball');
    assert.equal(load({ COMMENTARY_MODE: 'Over' }).commentaryMode, 'over');
  });

  it('an unknown mode falls back to "over" and says so, instead of stopping the server over a typo', () => {
    const c = load({ COMMENTARY_MODE: 'every-ball' });
    assert.equal(c.commentaryMode, 'over');
    assert.match(c.warnings.join('\n'), /COMMENTARY_MODE.*every-ball.*over/);
  });

  it('explicit limits win over the mode defaults', () => {
    const c = load({ COMMENTARY_MODE: 'ball', COMMENTARY_LLM_PER_DAY: '500', COMMENTARY_LLM_PER_MIN: '15' });
    assert.equal(c.commentaryPerDay, 500);
    assert.equal(c.commentaryPerMinute, 15);
    assert.equal(load({ COMMENTARY_LLM_PER_DAY: '0' }).commentaryPerDay, 0); // 0 really means "never use the AI"
  });

  it('an EMPTY limit counts as not set (a blank line in .env must not silently become 0)', () => {
    const c = load({ COMMENTARY_LLM_PER_DAY: '', COMMENTARY_LLM_PER_MIN: '  ' });
    assert.equal(c.commentaryPerDay, 90);
    assert.equal(c.commentaryPerMinute, 10);
  });

  it('a limit that is not a whole number falls back to the default and says so', () => {
    const c = load({ COMMENTARY_LLM_PER_DAY: 'lots', COMMENTARY_LLM_PER_MIN: '-3' });
    assert.equal(c.commentaryPerDay, 90);
    assert.equal(c.commentaryPerMinute, 10);
    assert.equal(c.warnings.length, 2);
  });

  it('LLM_MODEL_COMMENTARY and LLM_MODEL_COMMENTARY_FALLBACK choose the chain', () => {
    const c = load({ LLM_MODEL_COMMENTARY: 'vendor/model-a', LLM_MODEL_COMMENTARY_FALLBACK: 'vendor/model-b' });
    assert.deepEqual(c.commentaryModels, ['vendor/model-a', 'vendor/model-b']);
    assert.deepEqual(load({ LLM_MODEL_COMMENTARY: '', LLM_MODEL_COMMENTARY_FALLBACK: ' ' }).commentaryModels, ['openai/gpt-oss-20b', 'openai/gpt-oss-120b']);
  });

  it('the same model twice is used once', () => {
    assert.deepEqual(load({ LLM_MODEL_COMMENTARY: 'vendor/a', LLM_MODEL_COMMENTARY_FALLBACK: 'vendor/a' }).commentaryModels, ['vendor/a']);
  });

  it('commentary can NEVER use the model that Ask, moderation and summaries rely on', () => {
    const c = load({ LLM_MODEL_FAST: 'vendor/shared', LLM_MODEL_SMART: 'vendor/smart', LLM_MODEL_COMMENTARY: 'vendor/shared', LLM_MODEL_COMMENTARY_FALLBACK: 'vendor/smart' });
    assert.deepEqual(c.commentaryModels, []);
    assert.match(c.warnings.join('\n'), /vendor\/shared.*also used for Ask/);
    assert.match(c.warnings.join('\n'), /vendor\/smart.*also used for Ask/);
    // Only the clashing one is dropped.
    assert.deepEqual(load({ LLM_MODEL_FAST: 'vendor/shared', LLM_MODEL_COMMENTARY: 'vendor/shared' }).commentaryModels, ['openai/gpt-oss-120b']);
  });

  it('also protects the DEFAULT Ask and moderation model (qwen) if someone points commentary at it', () => {
    const c = load({ LLM_MODEL_COMMENTARY: 'qwen/qwen3.8-27b' });
    assert.deepEqual(c.commentaryModels, ['openai/gpt-oss-120b']);
    assert.equal(c.warnings.length, 1);
  });
});
