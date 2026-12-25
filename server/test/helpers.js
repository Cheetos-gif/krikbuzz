import { createPool, migrate } from '../src/db/pool.js';
import { ensureMatch } from '../src/store.js';

// Tests must NEVER reach the internet. The AI provider's daily allowance is small and belongs to the live site, so a
// test that called it would spend that allowance (and fail when it ran out). Every test that touches the server or the
// database imports this module, so this runs before any AI code: any fetch() to an address that is not this computer is refused with a clear message. AI code is
// tested against ./fakeGroq.js instead. (Database and WebSocket tests use their own local connections.)
const realFetch = globalThis.fetch;
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
globalThis.fetch = (input, init) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (!LOCAL.has(url.hostname)) {
    return Promise.reject(new Error(`tests must not use the real network (blocked ${url.origin}); use the fake in test/fakeGroq.js`));
  }
  return realFetch(input, init);
};

// Tests run against a separate database that is wiped between tests. Never point this at real data.
export async function testPool() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL is not set (see .env.example)');
  const pool = createPool(url);
  await migrate(pool);
  return pool;
}

// DELETE, not TRUNCATE: TRUNCATE needs an exclusive lock on every table, which deadlocks against a
// hub query still finishing from the previous test.
export async function resetDb(pool, { overs = 10 } = {}) {
  await pool.query(`
    DELETE FROM innings_summaries;
    DELETE FROM chat_messages;
    DELETE FROM predictions;
    DELETE FROM balls;
    DELETE FROM matches;
    DELETE FROM users;
  `);
  await ensureMatch(pool, { id: 'demo', overs });
}

export const testConfig = (overrides = {}) => ({
  jwtSecret: 'test-secret',
  adminEmails: ['admin@example.com'],
  trustProxy: 0,
  clientIpHeader: '',
  webDir: '',
  authRateMax: 1000,
  publicRateMax: 100000,
  corsOrigins: ['http://localhost:5173'],
  maxWsPerIp: 500,
  commentaryPerMinute: 1000,
  moderationPerMinute: 1000,
  askPerMinute: 1000,
  llm: null,
  ...overrides,
});
