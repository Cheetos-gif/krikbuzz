import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { BUCKETS, bucketOf, pointsFor } from '../src/predictions.js';
import { bowlBall } from '../src/sim/runner.js';
import { resetDb, testConfig, testPool } from './helpers.js';

let pool;
let app;
before(async () => {
  pool = await testPool();
  app = createApp({ pool, config: testConfig() });
});
after(() => pool.end());
beforeEach(() => resetDb(pool));

// Rigged random numbers (the odds table sums to 100): always a dot, a six, a wide, or a wicket.
const DOT = () => 0.1;
const SIX = () => 0.84;
const WIDE = () => 0.93;
const wicketRng = (() => {
  let i = 0;
  return () => [0.9, 0.1][i++ % 2]; // wicket, then its dismissal kind
})();
const bowl = async (n, rng) => {
  for (let i = 0; i < n; i++) await bowlBall(pool, 'demo', rng);
};

let counter = 0;
async function newFan(name = `Fan ${++counter}`) {
  const res = await request(app).post('/api/auth/signup').send({ email: `fan${counter}-${Date.now()}@example.com`, password: 'password123', name });
  return res.body.token;
}
const predict = (token, body) =>
  request(app).post('/api/matches/demo/predictions').set('Authorization', `Bearer ${token}`).send(body);
const board = async () => (await request(app).get('/api/matches/demo/leaderboard').expect(200)).body.leaderboard;

describe('scoring rules', () => {
  it('buckets runs as 0-5, 6-10, 11+', () => {
    assert.deepEqual([0, 5, 6, 10, 11, 36].map(bucketOf), ['0-5', '0-5', '6-10', '6-10', '11+', '11+']);
  });

  it('gives 10 for the right bucket, 3 for the bucket next to it, 0 for the far one', () => {
    const expected = {
      '0-5': { '0-5': 10, '6-10': 3, '11+': 0 },
      '6-10': { '0-5': 3, '6-10': 10, '11+': 3 },
      '11+': { '0-5': 0, '6-10': 3, '11+': 10 },
    };
    for (const actualBucket of BUCKETS) {
      const runs = { '0-5': 3, '6-10': 8, '11+': 14 }[actualBucket];
      for (const predicted of BUCKETS) assert.equal(pointsFor(predicted, runs), expected[actualBucket][predicted]);
    }
  });
});

describe('POST /api/matches/:id/predictions', () => {
  it('needs a login', async () => {
    await request(app).post('/api/matches/demo/predictions').send({ innings: 1, over: 1, bucket: '0-5' }).expect(401);
  });

  it('validates the body', async () => {
    const t = await newFan();
    for (const body of [
      { innings: 3, over: 1, bucket: '0-5' },
      { innings: 1, over: -1, bucket: '0-5' },
      { innings: 1, over: 1.5, bucket: '0-5' },
      { innings: 1, over: '1', bucket: '0-5' },
      { innings: 1, over: 1, bucket: '5-10' },
      { innings: 1, over: 10, bucket: '0-5' }, // the match has overs 0 to 9
      {},
    ]) {
      await predict(t, body).expect(400);
    }
    await request(app).post('/api/matches/nope/predictions').set('Authorization', `Bearer ${t}`).send({ innings: 1, over: 1, bucket: '0-5' }).expect(404);
  });

  it('accepts a prediction for an over that has not started, before and during play', async () => {
    const t = await newFan();
    const first = await predict(t, { innings: 1, over: 0, bucket: '6-10' }).expect(200); // before any ball
    assert.deepEqual(first.body.prediction, { cycle: 1, innings: 1, over: 0, bucket: '6-10', points: null });
    await bowl(3, DOT);
    await predict(t, { innings: 1, over: 1, bucket: '0-5' }).expect(200); // next over
    await predict(t, { innings: 1, over: 7, bucket: '11+' }).expect(200); // any later over
  });

  it('is locked once the first ball of the over is saved, even if that ball is a wide', async () => {
    const t = await newFan();
    await bowl(1, WIDE); // a wide is ball one of over 0 and is not even a legal ball
    const res = await predict(t, { innings: 1, over: 0, bucket: '0-5' }).expect(409);
    assert.match(res.body.error, /locked/);
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM predictions');
    assert.equal(rows[0].n, 0);
  });

  it('is locked for overs already bowled, and open for the one after', async () => {
    const t = await newFan();
    await bowl(7, DOT); // over 0 done, one ball into over 1
    await predict(t, { innings: 1, over: 0, bucket: '0-5' }).expect(409);
    await predict(t, { innings: 1, over: 1, bucket: '0-5' }).expect(409);
    await predict(t, { innings: 1, over: 2, bucket: '0-5' }).expect(200);
  });

  it('the next innings is open too, but a finished one is closed', async () => {
    const t = await newFan();
    await predict(t, { innings: 2, over: 3, bucket: '0-5' }).expect(200); // the chase has not started
    await bowl(10, wicketRng); // all out: innings 1 is over, innings 2 is now being played
    const res = await predict(t, { innings: 1, over: 8, bucket: '0-5' }).expect(409);
    assert.equal(res.body.openInnings, 2);
  });

  it('allows one prediction per fan per over, and another fan can predict the same over', async () => {
    const [a, b] = [await newFan(), await newFan()];
    await predict(a, { innings: 1, over: 2, bucket: '0-5' }).expect(200);
    await predict(a, { innings: 1, over: 2, bucket: '0-5' }).expect(409);
    await predict(a, { innings: 1, over: 2, bucket: '11+' }).expect(409); // changing your mind is not allowed either
    await predict(b, { innings: 1, over: 2, bucket: '0-5' }).expect(200);
  });

  it('a fan double-tapping (racing requests) gets exactly one prediction', async () => {
    const t = await newFan();
    const results = await Promise.all(
      Array.from({ length: 6 }, () => predict(t, { innings: 1, over: 4, bucket: '6-10' })),
    );
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409, 409, 409, 409]);
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM predictions');
    assert.equal(rows[0].n, 1);
  });

  it('a prediction racing the over starting is either accepted before it or locked after it, never both', async () => {
    // Fire the first ball of over 0 and a prediction for over 0 at the same moment, many times over.
    for (let round = 0; round < 8; round++) {
      await resetDb(pool);
      const t = await newFan();
      const [res] = await Promise.all([predict(t, { innings: 1, over: 0, bucket: '0-5' }), bowlBall(pool, 'demo', DOT)]);
      const { rows } = await pool.query('SELECT count(*)::int AS n FROM predictions');
      if (res.status === 200) assert.equal(rows[0].n, 1);
      else {
        assert.equal(res.status, 409);
        assert.equal(rows[0].n, 0);
      }
    }
  });
});

describe('scoring an over and the leaderboard', () => {
  it('scores when the sixth legal ball is bowled: 10 exact, 3 next to it, 0 otherwise', async () => {
    const [a, b, c] = [await newFan('Asha'), await newFan('Bilal'), await newFan('Chitra')];
    await predict(a, { innings: 1, over: 0, bucket: '11+' }).expect(200);
    await predict(b, { innings: 1, over: 0, bucket: '6-10' }).expect(200);
    await predict(c, { innings: 1, over: 0, bucket: '0-5' }).expect(200);
    await bowl(5, SIX);
    assert.deepEqual((await board()).map((r) => r.points), [0, 0, 0]); // over not finished yet
    await bowl(1, SIX); // 36 runs
    const lb = await board();
    assert.deepEqual(lb.map((r) => [r.name, r.points, r.rank]), [['Asha', 10, 1], ['Bilal', 3, 2], ['Chitra', 0, 3]]);
    assert.equal(lb[0].correct, 1);
  });

  it('counts extras, and a wide does not end the over', async () => {
    const t = await newFan();
    await predict(t, { innings: 1, over: 0, bucket: '11+' }).expect(200);
    await bowl(1, WIDE); // 1 run, not a legal ball
    await bowl(5, SIX); // 5 legal balls so far: the over is still open
    assert.equal((await board())[0].points, 0);
    await bowl(1, SIX); // sixth legal ball: 1 + 36 runs
    assert.equal((await board())[0].points, 10);
  });

  it('a fully quiet over scores 0-5 as exact', async () => {
    const t = await newFan();
    await predict(t, { innings: 1, over: 0, bucket: '0-5' }).expect(200);
    await bowl(6, DOT);
    assert.equal((await board())[0].points, 10);
  });

  it('scores a part-played final over when the innings ends, and settles overs that were never bowled', async () => {
    const t = await newFan();
    await predict(t, { innings: 1, over: 1, bucket: '0-5' }).expect(200); // overs 1 gets 4 balls (10 wickets)
    await predict(t, { innings: 1, over: 5, bucket: '0-5' }).expect(200); // never bowled
    await bowl(10, wicketRng); // ten wickets in ten balls
    const { rows } = await pool.query('SELECT over_no, points FROM predictions ORDER BY over_no');
    // Over 5 is never bowled, so it is settled at 0 rather than left unscored forever.
    assert.deepEqual(rows, [{ over_no: 1, points: 10 }, { over_no: 5, points: 0 }]);
  });

  it('never scores an over twice', async () => {
    const t = await newFan();
    await predict(t, { innings: 1, over: 0, bucket: '0-5' }).expect(200);
    await bowl(6, DOT);
    await bowl(12, SIX);
    assert.equal((await board())[0].points, 10);
  });

  it('adds points over several overs, orders by points, and ties share a rank', async () => {
    const [a, b, c] = [await newFan('Asha'), await newFan('Bilal'), await newFan('Chitra')];
    for (const [tok, buckets] of [[a, ['0-5', '0-5']], [b, ['0-5', '11+']], [c, ['0-5', '11+']]]) {
      await predict(tok, { innings: 1, over: 0, bucket: buckets[0] }).expect(200);
      await predict(tok, { innings: 1, over: 1, bucket: buckets[1] }).expect(200);
    }
    await bowl(6, DOT); // over 0: 0 runs -> everyone predicted 0-5 -> 10 each
    await bowl(6, SIX); // over 1: 36 runs -> 11+ is exact
    const lb = await board();
    assert.deepEqual(lb.map((r) => [r.name, r.points, r.rank]), [['Bilal', 20, 1], ['Chitra', 20, 1], ['Asha', 10, 3]]);
  });

  it('the leaderboard is public and 404s for an unknown match', async () => {
    await request(app).get('/api/matches/nope/leaderboard').expect(404);
    assert.deepEqual(await board(), []);
  });

  it('GET /predictions/me lists my predictions for the current innings with their points', async () => {
    const [a, b] = [await newFan(), await newFan()];
    await predict(a, { innings: 1, over: 0, bucket: '0-5' }).expect(200);
    await predict(a, { innings: 1, over: 3, bucket: '6-10' }).expect(200);
    await predict(b, { innings: 1, over: 0, bucket: '11+' }).expect(200);
    await bowl(6, DOT);
    const res = await request(app).get('/api/matches/demo/predictions/me').set('Authorization', `Bearer ${a}`).expect(200);
    assert.deepEqual(res.body.predictions.map((p) => [p.over, p.bucket, p.points]), [[0, '0-5', 10], [3, '6-10', null]]);
    await request(app).get('/api/matches/demo/predictions/me').expect(401);
  });
});
