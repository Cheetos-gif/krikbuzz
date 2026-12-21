import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { bus } from '../src/bus.js';
import { bowlBall } from '../src/sim/runner.js';
import { inningsBalls } from '../src/store.js';
import { isGrounded } from '../src/services/grounding.js';
import { createSummaries, summaryFacts } from '../src/services/summary.js';
import { resetDb, testConfig, testPool } from './helpers.js';

let pool;
before(async () => {
  pool = await testPool();
});
after(() => pool.end());
beforeEach(() => resetDb(pool, { overs: 1 })); // one over a side: an innings is six balls

const quietLog = { warn() {}, error() {} };
const DOT = () => 0.1;
const SINGLE = () => 0.5;
const makeService = (opts = {}) => createSummaries({ pool, model: 'smart', log: quietLog, ...opts });
const rows = async () => (await pool.query('SELECT * FROM innings_summaries ORDER BY innings')).rows;
const captureMessages = () => {
  const seen = [];
  const on = (m) => seen.push(m.message);
  bus.on('message', on);
  return { seen, stop: () => bus.off('message', on) };
};
const finishFirstInnings = async (rng = DOT) => {
  for (let i = 0; i < 6; i++) await bowlBall(pool, 'demo', rng);
};
const llmSaying = (text, calls = []) => ({
  complete: async (args) => {
    calls.push(args);
    if (text instanceof Error) throw text;
    return typeof text === 'string' ? text : JSON.stringify(text);
  },
});

describe('innings summary (template)', () => {
  it('writes exactly 3 highlights from the facts, once, when an innings ends', async () => {
    await finishFirstInnings();
    const cap = captureMessages();
    const out = await makeService().generate({ matchId: 'demo', cycle: 1, innings: 1 });
    cap.stop();
    assert.equal(out.source, 'template');
    assert.equal(out.highlights.length, 3);
    assert.match(out.summary, /Mumbai Mavericks scored 0\/0 in 1\.0 overs/);
    assert.match(out.summary, /target of 1/);
    assert.equal((await rows()).length, 1);
    assert.deepEqual(cap.seen.map((m) => [m.type, m.innings, m.highlights.length]), [['summary', 1, 3]]);
  });

  it('is generated only once, even if asked again or asked at the same moment', async () => {
    await finishFirstInnings();
    const service = makeService();
    const results = await Promise.all([1, 2, 3].map(() => service.generate({ matchId: 'demo', cycle: 1, innings: 1 })));
    assert.equal(results.filter(Boolean).length, 1);
    assert.equal(await service.generate({ matchId: 'demo', cycle: 1, innings: 1 }), null);
    assert.equal((await rows()).length, 1);
  });

  it('every number in a template summary comes from the facts', async () => {
    for (let i = 0; i < 6; i++) await bowlBall(pool, 'demo', i % 2 ? () => 0.84 : () => 0.75);
    const balls = await inningsBalls(pool, 'demo', 1, 1);
    const facts = summaryFacts(balls, { oversPerSide: 1 });
    const out = await makeService().generate({ matchId: 'demo', cycle: 1, innings: 1 });
    assert.ok(isGrounded([out.summary, ...out.highlights].join(' '), facts));
    assert.match(out.highlights[2], /biggest over was over 1, worth 30 runs/);
  });

  it('states the result when the chase ends the match', async () => {
    await finishFirstInnings(DOT); // 0 runs, target 1
    await bowlBall(pool, 'demo', SINGLE); // the chase gets there at once
    const out = await makeService().generate({ matchId: 'demo', cycle: 1, innings: 2 });
    assert.match(out.summary, /Chennai Chargers scored 1\/0/);
    assert.match(out.summary, /Result: Chennai Chargers won by 10 wickets/);
  });

  it('is generated automatically when the last ball of an innings is bowled, and pushed to fans', async () => {
    const service = makeService();
    service.start();
    const cap = captureMessages();
    try {
      await finishFirstInnings();
      for (let i = 0; i < 50 && (await rows()).length === 0; i++) await new Promise((r) => setTimeout(r, 20));
    } finally {
      service.stop();
      cap.stop();
    }
    assert.equal((await rows()).length, 1);
    assert.equal(cap.seen.filter((m) => m.type === 'summary').length, 1);
  });
});

describe('innings summary (AI)', () => {
  const good = { summary: 'Mumbai Mavericks scored 0/0 in 1.0 overs.', highlights: ['Aarav Sharma faced 6 balls.', 'Siddharth Pillai bowled the over.', 'No runs came in over 1.'] };

  it('uses a grounded AI summary and sends the AI only the facts', async () => {
    await finishFirstInnings();
    const calls = [];
    const out = await makeService({ llm: llmSaying(good, calls) }).generate({ matchId: 'demo', cycle: 1, innings: 1 });
    assert.equal(out.source, 'ai');
    assert.deepEqual(out.highlights, good.highlights);
    assert.match(calls[0].system, /NEVER state a number that is not in the FACTS/);
    const facts = JSON.parse(calls[0].user.replace('FACTS:\n', ''));
    assert.equal(facts.runs, 0);
    assert.ok(facts.topScorers.length >= 1);
  });

  it('falls back to the template for an invented number, a wrong highlight count, junk, or an outage', async () => {
    await finishFirstInnings();
    const bad = [
      { ...good, highlights: ['They hit 14 sixes.', ...good.highlights.slice(1)] },
      { ...good, highlights: good.highlights.slice(0, 2) },
      { ...good, highlights: [...good.highlights, 'A fourth highlight.'] },
      { summary: 5, highlights: good.highlights },
      'Here is your summary: great innings!',
      new Error('HTTP 429'),
    ];
    for (const reply of bad) {
      await pool.query('DELETE FROM innings_summaries');
      const out = await makeService({ llm: llmSaying(reply) }).generate({ matchId: 'demo', cycle: 1, innings: 1 });
      assert.equal(out.source, 'template', JSON.stringify(reply));
      assert.equal(out.highlights.length, 3);
    }
  });
});

describe('GET /api/matches/:id/summaries', () => {
  it('lists the latest summaries, newest first', async () => {
    const app = createApp({ pool, config: testConfig() });
    await finishFirstInnings();
    await bowlBall(pool, 'demo', SINGLE);
    const service = makeService();
    await service.generate({ matchId: 'demo', cycle: 1, innings: 1 });
    await service.generate({ matchId: 'demo', cycle: 1, innings: 2 });
    const res = await request(app).get('/api/matches/demo/summaries').expect(200);
    assert.deepEqual(res.body.summaries.map((s) => s.innings), [2, 1]);
    assert.equal(res.body.summaries[0].highlights.length, 3);
    await request(app).get('/api/matches/nope/summaries').expect(404);
  });
});
