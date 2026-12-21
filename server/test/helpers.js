import { createPool, migrate } from '../src/db/pool.js';
import { ensureMatch } from '../src/store.js';

// Tests run against a separate database that is wiped between tests. Never point this at real data.
export async function testPool() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) throw new Error('TEST_DATABASE_URL is not set (see .env.example)');
  const pool = createPool(url);
  await migrate(pool);
  return pool;
}

export async function resetDb(pool, { overs = 10 } = {}) {
  await pool.query('TRUNCATE innings_summaries, chat_messages, predictions, balls, matches, users RESTART IDENTITY CASCADE');
  await ensureMatch(pool, { id: 'demo', overs });
}

export const testConfig = (overrides = {}) => ({
  jwtSecret: 'test-secret',
  adminEmails: ['admin@example.com'],
  trustProxy: 0,
  authRateMax: 1000,
  ...overrides,
});
