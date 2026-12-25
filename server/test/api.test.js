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
  it('answers with exactly the body the brief specifies, and nothing else', async () => {
    const res = await request(app).get('/api/health').expect(200);
    assert.deepEqual(res.body, { status: 'ok' });
  });

  it('reports whether the AI key arrived on a separate details route', async () => {
    const res = await request(app).get('/api/health/details').expect(200);
    assert.equal(res.body.status, 'ok');
    assert.equal(res.body.ai, 'fallback'); // no LLM key in tests; a deploy should report 'enabled'
    assert.ok(Math.abs(res.body.serverTime - Date.now()) < 5000);
  });

  it('shows the AI commentary counts when the server has them, so it is easy to see the AI working', async () => {
    const stats = { mode: 'over', lines: { ai: 12, template: 6 }, skipped: { 'no-fans': 6 }, models: {} };
    const withStats = createApp({ pool, config: testConfig(), commentaryStats: () => stats });
    const res = await request(withStats).get('/api/health/details').expect(200);
    assert.deepEqual(res.body.commentary, stats);
    const without = await request(app).get('/api/health/details').expect(200);
    assert.equal('commentary' in without.body, false);
    assert.deepEqual((await request(withStats).get('/api/health').expect(200)).body, { status: 'ok' }); // the contract body is untouched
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
    assert.deepEqual(res.body, { balls: [], nextSince: 5, more: false });
  });

  it('rejects a bad since and an unknown match, and answers an out-of-range since with 400 not 500', async () => {
    await request(app).get('/api/matches/demo/balls?since=abc').expect(400);
    await request(app).get('/api/matches/demo/balls?since=-1').expect(400);
    await request(app).get('/api/matches/demo/balls?since=99999999999999').expect(400); // bigger than an int column
    await request(app).get('/api/matches/demo/balls?limit=0').expect(400);
    await request(app).get('/api/matches/nope/balls').expect(404);
  });

  it('treats an empty since as 0, so a client with nothing yet still gets the feed', async () => {
    await bowlMany(3);
    const res = await request(app).get('/api/matches/demo/balls?since=').expect(200);
    assert.deepEqual(res.body.balls.map((b) => b.seq), [1, 2, 3]);
  });

  it('pages a long history instead of returning every ball ever bowled', async () => {
    await bowlMany(40);
    const first = await request(app).get('/api/matches/demo/balls?limit=25').expect(200);
    assert.equal(first.body.balls.length, 25);
    assert.equal(first.body.more, true);
    assert.equal(first.body.nextSince, 25);
    const rest = await request(app).get(`/api/matches/demo/balls?since=${first.body.nextSince}&limit=25`).expect(200);
    assert.deepEqual(rest.body.balls.map((b) => b.seq), Array.from({ length: 15 }, (_, i) => 26 + i));
    assert.equal(rest.body.more, false);
  });

  it('clamps an oversized limit to the hard page cap rather than rejecting it', async () => {
    await bowlMany(12);
    const res = await request(app).get('/api/matches/demo/balls?limit=9999').expect(200);
    assert.equal(res.body.balls.length, 12);
    assert.equal(res.body.more, false); // 12 < the 2,000-ball cap, so there is nothing to page on to
  });

  describe('with a long history (2,100 balls)', () => {
    // One SQL statement writes 2,100 balls: far quicker than bowling them. Only seq matters here.
    beforeEach(async () => {
      await pool.query(
        `INSERT INTO balls (match_id, seq, cycle, innings, batting_team, over_no, ball_in_over, legal, batter, non_striker, bowler,
                            bat_runs, extras, runs, wicket, score_runs, score_wickets, legal_balls)
         SELECT 'demo', s, 1, 1, 'a', (s - 1) / 6, ((s - 1) % 6) + 1, true, 'A', 'B', 'C', 0, 0, 0, false, 0, 0, s
           FROM generate_series(1, 2100) AS s`,
      );
      await pool.query("UPDATE matches SET last_seq = 2100 WHERE id = 'demo'");
    });

    it('returns up to 2,000 balls in one request, and says there are more', async () => {
      const res = await request(app).get('/api/matches/demo/balls?since=0').expect(200);
      assert.equal(res.body.balls.length, 2000);
      assert.equal(res.body.balls[0].seq, 1);
      assert.equal(res.body.balls.at(-1).seq, 2000);
      assert.equal(res.body.more, true);
      assert.equal(res.body.nextSince, 2000);
    });

    it('an explicit limit of 2000 is allowed, and anything larger is held to 2000', async () => {
      assert.equal((await request(app).get('/api/matches/demo/balls?since=0&limit=2000').expect(200)).body.balls.length, 2000);
      assert.equal((await request(app).get('/api/matches/demo/balls?since=0&limit=5000').expect(200)).body.balls.length, 2000);
    });

    it('following nextSince until more is false returns every ball once, in order', async () => {
      const seen = [];
      let since = 0;
      let more = true;
      let pages = 0;
      while (more) {
        const res = await request(app).get(`/api/matches/demo/balls?since=${since}`).expect(200);
        seen.push(...res.body.balls.map((b) => b.seq));
        since = res.body.nextSince;
        more = res.body.more;
        pages += 1;
        assert.ok(pages < 10, 'paging must end');
      }
      assert.equal(pages, 2);
      assert.deepEqual(seen, Array.from({ length: 2100 }, (_, i) => i + 1));
    });

    it('a client that asks for everything after a ball 1,500 back gets it in ONE request', async () => {
      const res = await request(app).get('/api/matches/demo/balls?since=600').expect(200);
      assert.equal(res.body.balls.length, 1500);
      assert.equal(res.body.more, false);
    });
  });
});

describe('GET /api/matches/:id', () => {
  it('tells a client which over it can predict right now', async () => {
    await bowlMany(13, 4); // two overs done, one ball into the third
    const { body } = await request(app).get('/api/matches/demo').expect(200);
    const legal = body.scoreboard.legalBalls;
    assert.equal(body.predictionWindow.innings, body.innings);
    assert.equal(body.predictionWindow.nextOver, Math.floor(legal / 6) + 1);
    assert.deepEqual(body.predictionWindow.buckets, ['0-5', '6-10', '11+']);
  });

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
