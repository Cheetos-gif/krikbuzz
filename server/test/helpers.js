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
