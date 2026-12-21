import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { mulberry32 } from '../src/sim/engine.js';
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

async function bowlMany(n, seed = 1) {
  const rng = mulberry32(seed);
  for (let i = 0; i < n; i++) await bowlBall(pool, 'demo', rng);
}

describe('GET /api/health', () => {
  it('answers ok', async () => {
    const res = await request(app).get('/api/health').expect(200);
    assert.deepEqual(res.body, { status: 'ok' });
  });
});

describe('GET /api/matches', () => {
  it('lists the demo match, with no score before the first ball', async () => {
    const res = await request(app).get('/api/matches').expect(200);
    assert.equal(res.body.matches.length, 1);
    assert.equal(res.body.matches[0].id, 'demo');
    assert.equal(res.body.matches[0].lastBall, null);
  });

  it('shows the latest score from the newest ball', async () => {
    await bowlMany(15);
    const { body } = await request(app).get('/api/matches').expect(200);
    const balls = (await request(app).get('/api/matches/demo/balls')).body.balls;
    const last = balls.at(-1);
    assert.equal(body.matches[0].lastSeq, 15);
    assert.equal(body.matches[0].lastBall.runs, last.scoreRuns);
    assert.equal(body.matches[0].lastBall.wickets, last.scoreWickets);
  });
});

describe('GET /api/matches/:id/balls', () => {
  it('returns every ball after since, in seq order', async () => {
    await bowlMany(20);
    const all = (await request(app).get('/api/matches/demo/balls').expect(200)).body.balls;
    assert.equal(all.length, 20);
    const tail = (await request(app).get('/api/matches/demo/balls?since=12').expect(200)).body.balls;
    assert.deepEqual(tail.map((b) => b.seq), [13, 14, 15, 16, 17, 18, 19, 20]);
    assert.ok(tail.every((b) => b.type === 'ball'));
  });

  it('returns an empty list when the fan is already up to date', async () => {
    await bowlMany(5);
    const res = await request(app).get('/api/matches/demo/balls?since=5').expect(200);
    assert.deepEqual(res.body, { balls: [] });
  });

  it('rejects a bad since and an unknown match', async () => {
    await request(app).get('/api/matches/demo/balls?since=abc').expect(400);
    await request(app).get('/api/matches/demo/balls?since=-1').expect(400);
    await request(app).get('/api/matches/nope/balls').expect(404);
  });
});

describe('GET /api/matches/:id', () => {
  it('returns the live scoreboard for the innings in progress', async () => {
    await bowlMany(30, 4);
    const { body } = await request(app).get('/api/matches/demo').expect(200);
    const last = (await request(app).get('/api/matches/demo/balls')).body.balls.at(-1);
    assert.equal(body.lastSeq, 30);
    assert.equal(body.scoreboard.runs, last.scoreRuns);
    assert.equal(body.scoreboard.wickets, last.scoreWickets);
    assert.equal(body.scoreboard.overs, `${Math.floor(last.legalBalls / 6)}.${last.legalBalls % 6}`);
  });

  it('shows the target and required rate during the chase', async () => {
    await pool.query("UPDATE matches SET overs = 2 WHERE id = 'demo'");
    // Bowl until the second innings has started and had at least one ball.
    const rng = mulberry32(8);
    let ball;
    do ball = await bowlBall(pool, 'demo', rng);
    while (ball.innings === 1 || ball.inningsEnd);
    const { body } = await request(app).get('/api/matches/demo').expect(200);
    assert.equal(body.innings, 2);
    assert.ok(body.firstInnings.runs >= 0);
    assert.equal(body.chase.target, body.firstInnings.runs + 1);
    assert.equal(body.chase.runsNeeded, body.chase.target - body.scoreboard.runs);
  });

  it('404s for an unknown match', async () => {
    await request(app).get('/api/matches/nope').expect(404);
  });
});
