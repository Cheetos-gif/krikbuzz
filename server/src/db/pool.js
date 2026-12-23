import { readFileSync } from 'node:fs';
import pg from 'pg';

export function createPool(connectionString, { log = console } = {}) {
  if (!connectionString) throw new Error('DATABASE_URL is not set (see .env.example)');
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    // Without these, pg waits FOREVER (in practice, until the operating system gives up: over two minutes
    // for a connection to an address that no longer answers). Found by deleting the database pod in
    // Kubernetes: the cluster's DNS still returned the old pod's address for a few seconds, and the
    // match simulator froze waiting on it. Fail fast instead, so the next tick tries again.
    connectionTimeoutMillis: 5_000, // opening a connection
    query_timeout: 15_000, // a query that never answers is abandoned by us ...
    statement_timeout: 15_000, // ... and cancelled by the database itself
    keepAlive: true, // detect a connection whose far end has silently disappeared
    keepAliveInitialDelayMillis: 10_000,
  });
  // A pooled connection that is sitting idle can be cut from the database's side: Postgres restarts, the
  // network blips, a container is replaced. The pool then emits an 'error' event, and Node treats an 'error'
  // event with no listener as FATAL, so without this line one dropped connection kills the whole server in
  // the middle of a match. With it, the dead connection is simply discarded and the next query opens a new
  // one. (Reproduced with pg_terminate_backend; see test/db.test.js.)
  pool.on('error', (err) => log.error(`database: an idle connection was lost (${err.message}); it will be replaced`));
  return pool;
}

export async function migrate(pool) {
  const sql = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  await pool.query(sql);
}

// Waits until the database answers, instead of crashing the moment it does not. When the server restarts
// while Postgres is also restarting (a node reboot, a redeploy), the database is briefly unreachable. A
// container that exits at once would loop through crash-and-restart with growing delays; waiting a few
// seconds lets it come up as soon as the database does. Gives up after `attempts` so a real misconfiguration
// (wrong host, wrong password) still fails loudly instead of waiting forever.
export async function waitForDatabase(pool, { attempts = 30, delayMs = 2000, log = console, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      await pool.query('SELECT 1');
      if (attempt > 1) log.log(`database: reachable after ${attempt} attempts`);
      return;
    } catch (err) {
      if (attempt >= attempts) throw new Error(`database still unreachable after ${attempts} attempts: ${err.message}`);
      log.warn(`database: not reachable yet (${err.code ?? err.message}); attempt ${attempt} of ${attempts}, retrying in ${delayMs / 1000}s`);
      await sleep(delayMs);
    }
  }
}
