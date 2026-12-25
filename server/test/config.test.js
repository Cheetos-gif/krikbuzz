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
