import assert from 'node:assert/strict';
import net from 'node:net';
import { describe, it } from 'node:test';
import pg from 'pg';
import { createPool, waitForDatabase } from '../src/db/pool.js';
import { bowlBall } from '../src/sim/runner.js';

const quiet = () => {
  const lines = [];
  return { lines, log: { log: (m) => lines.push(m), warn: (m) => lines.push(m), error: (m) => lines.push(m) } };
};

describe('losing a database connection', () => {
  it('does not crash the process, and the pool recovers on the next query', async () => {
    const { lines, log } = quiet();
    const pool = createPool(process.env.TEST_DATABASE_URL, { log });
    try {
      await pool.query('select 1'); // the connection now sits idle in the pool

      // Cut it from the database's side, as a Postgres restart or a network blip would.
      const killer = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
      await killer.connect();
      const { rowCount } = await killer.query(
        'select pg_terminate_backend(pid) from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()',
      );
      await killer.end();
      assert.ok(rowCount >= 1, 'expected to terminate the idle pooled connection');

      // Without the pool's error handler, Node throws "Unhandled 'error' event" here and the whole test
      // process dies. Reaching the next line IS the assertion.
      await new Promise((r) => setTimeout(r, 300));
      assert.ok(lines.some((l) => /idle connection was lost/.test(l)), 'the loss should be logged');

      const { rows } = await pool.query('select 42 as answer');
      assert.equal(rows[0].answer, 42);
    } finally {
      await pool.end();
    }
  });

  it('has an error listener on every pool it creates', async () => {
    const pool = createPool('postgres://u:p@localhost:5432/x');
    try {
      assert.ok(pool.listenerCount('error') >= 1);
    } finally {
      await pool.end();
    }
  });
});

describe('waiting for the database at start-up', () => {
  const flaky = (failures) => {
    let calls = 0;
    return {
      get calls() {
        return calls;
      },
      query: async () => {
        calls += 1;
        if (calls <= failures) throw Object.assign(new Error('getaddrinfo EAI_AGAIN db'), { code: 'EAI_AGAIN' });
        return { rows: [{ '?column?': 1 }] };
      },
    };
  };
  const instant = { sleep: async () => {} };

  it('returns at once when the database is already there', async () => {
    const db = flaky(0);
    await waitForDatabase(db, { ...instant, log: quiet().log });
    assert.equal(db.calls, 1);
  });

  it('keeps trying through a short outage and then carries on', async () => {
    const { lines, log } = quiet();
    const db = flaky(3);
    await waitForDatabase(db, { ...instant, log });
    assert.equal(db.calls, 4);
    assert.ok(lines.some((l) => /not reachable yet.*attempt 1 of 30/.test(l)));
    assert.ok(lines.some((l) => /reachable after 4 attempts/.test(l)));
  });

  it('waits the configured time between attempts', async () => {
    const waits = [];
    await waitForDatabase(flaky(2), { delayMs: 1500, sleep: async (ms) => waits.push(ms), log: quiet().log });
    assert.deepEqual(waits, [1500, 1500]);
  });

  it('gives up with a clear message when the database never comes, so a wrong address still fails loudly', async () => {
    const db = flaky(Infinity);
    await assert.rejects(waitForDatabase(db, { attempts: 5, ...instant, log: quiet().log }), /still unreachable after 5 attempts.*EAI_AGAIN/);
    assert.equal(db.calls, 5);
  });
});

describe('a database that stops answering', () => {
  it('fails within seconds instead of hanging for minutes (the match must not freeze)', async () => {
    // A server that accepts the connection and then says nothing, like an address that no longer answers.
    const held = [];
    const silent = net.createServer((socket) => held.push(socket));
    await new Promise((r) => silent.listen(0, '127.0.0.1', r));
    const pool = createPool(`postgres://u:p@127.0.0.1:${silent.address().port}/x`, { log: quiet().log });
    try {
      const started = Date.now();
      await assert.rejects(pool.query('select 1'), /timeout/i);
      const took = Date.now() - started;
      assert.ok(took >= 4000 && took < 9000, `expected to give up after about 5 s, took ${took} ms`);
    } finally {
      await pool.end().catch(() => {});
      held.forEach((s) => s.destroy());
      await new Promise((r) => silent.close(r));
    }
  });

  it('has a deadline on queries and keeps connections alive', async () => {
    const pool = createPool('postgres://u:p@localhost:5432/x');
    try {
      assert.equal(pool.options.connectionTimeoutMillis, 5000);
      assert.equal(pool.options.query_timeout, 15000);
      assert.equal(pool.options.statement_timeout, 15000);
      assert.equal(pool.options.keepAlive, true);
    } finally {
      await pool.end();
    }
  });
});

describe('bowling a ball when the connection is bad', () => {
  // A stand-in connection: each query is answered by `script`, and release() records how it was called.
  function fakePool(script) {
    const released = [];
    const client = { query: async (sql) => script(String(sql)), release: (arg) => released.push(arg) };
    return { pool: { connect: async () => client }, released };
  }
  const refuse = (message) => () => Promise.reject(new Error(message));

  it('destroys the connection when even the rollback fails, so a dead connection is never reused', async () => {
    const { pool, released } = fakePool((sql) => (sql === 'BEGIN' ? {} : refuse('connection terminated unexpectedly')()));
    await assert.rejects(bowlBall(pool, 'demo'), /connection terminated/);
    assert.deepEqual(released, [true]); // release(true) = throw this connection away
  });

  it('keeps a healthy connection when the rollback works, for example after an ordinary error', async () => {
    const { pool, released } = fakePool((sql) => {
      if (sql === 'BEGIN' || sql === 'ROLLBACK') return {};
      return { rows: [] }; // the match does not exist
    });
    await assert.rejects(bowlBall(pool, 'nope'), /unknown match/);
    assert.deepEqual(released, [undefined]); // release() = give it back to the pool
  });
});
