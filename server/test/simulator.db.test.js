import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { bus } from '../src/bus.js';
import { mulberry32 } from '../src/sim/engine.js';
import { bowlBall } from '../src/sim/runner.js';
import { computeScorecard } from '../src/scorecard.js';
import { ballsSince } from '../src/store.js';
import { resetDb, testPool } from './helpers.js';

let pool;
before(async () => {
  pool = await testPool();
});
after(() => pool.end());
beforeEach(() => resetDb(pool, { overs: 3 })); // 3 overs a side keeps whole matches short

async function bowlMany(n, seed = 1) {
  const rng = mulberry32(seed);
  for (let i = 0; i < n; i++) await bowlBall(pool, 'demo', rng);
}

describe('simulator persistence', () => {
  it('stores every ball with a gap-free seq that keeps rising across innings and cycles', async () => {
    await bowlMany(150); // 3-over matches: far more than one full cycle
    const balls = await ballsSince(pool, 'demo', 0);
    assert.equal(balls.length, 150);
    assert.deepEqual(balls.map((b) => b.seq), Array.from({ length: 150 }, (_, i) => i + 1));
    assert.ok(balls.at(-1).cycle > 1, 'expected the match to have looped');
    const { rows } = await pool.query("SELECT last_seq, cycle FROM matches WHERE id = 'demo'");
    assert.equal(rows[0].last_seq, 150);
  });

  it('resumes exactly where it stopped: the next ball continues the stored innings', async () => {
    await bowlMany(10);
    const before = (await ballsSince(pool, 'demo', 0)).at(-1);
    await bowlMany(1, 99); // a fresh rng, as after a server restart
    const next = (await ballsSince(pool, 'demo', 0)).at(-1);
    assert.equal(next.seq, before.seq + 1);
    assert.equal(next.scoreRuns, before.scoreRuns + next.runs);
    assert.equal(next.legalBalls, before.legalBalls + (next.legal ? 1 : 0));
  });

  it('announces a ball on the bus only after it is saved', async () => {
    let heardSeq = null;
    let savedWhenHeard = null;
    const onBall = async (ball) => {
      heardSeq = ball.seq;
      const { rowCount } = await pool.query('SELECT 1 FROM balls WHERE match_id = $1 AND seq = $2', ['demo', ball.seq]);
      savedWhenHeard = rowCount === 1;
    };
    bus.once('ball', onBall);
    await bowlBall(pool, 'demo', mulberry32(3));
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(heardSeq, 1);
    assert.equal(savedWhenHeard, true);
  });

  it('two balls bowled at once still get different seqs', async () => {
    const rng = mulberry32(5);
    await Promise.all([bowlBall(pool, 'demo', rng), bowlBall(pool, 'demo', rng), bowlBall(pool, 'demo', rng)]);
    const balls = await ballsSince(pool, 'demo', 0);
    assert.deepEqual(balls.map((b) => b.seq), [1, 2, 3]);
  });
});

describe('scorecard correctness', () => {
  it('recomputing from scratch matches the snapshot stored on every ball, for whole matches', async () => {
    await bowlMany(220, 11);
    const balls = await ballsSince(pool, 'demo', 0);
    const innings = Map.groupBy(balls, (b) => `${b.cycle}-${b.innings}`);
    assert.ok(innings.size >= 4, 'expected several complete innings');
    let checked = 0;
    for (const list of innings.values()) {
      for (let i = 0; i < list.length; i++) {
        const card = computeScorecard(list.slice(0, i + 1));
        const snap = list[i];
        assert.equal(card.runs, snap.scoreRuns, `seq ${snap.seq} runs`);
        assert.equal(card.wickets, snap.scoreWickets, `seq ${snap.seq} wickets`);
        assert.equal(card.legalBalls, snap.legalBalls, `seq ${snap.seq} legal balls`);
        checked++;
      }
    }
    assert.ok(checked >= 200);
  });

  it('batter and bowler figures add up to the team totals', async () => {
    await bowlMany(60, 21);
    const balls = (await ballsSince(pool, 'demo', 0)).filter((b) => b.cycle === 1 && b.innings === 1);
    const card = computeScorecard(balls);
    const batRuns = card.batters.reduce((n, b) => n + b.runs, 0);
    assert.equal(batRuns + card.extras, card.runs);
    assert.equal(card.bowlers.reduce((n, b) => n + b.legalBalls, 0), card.legalBalls);
    assert.equal(card.batters.filter((b) => b.out).length, card.wickets);
  });
});
