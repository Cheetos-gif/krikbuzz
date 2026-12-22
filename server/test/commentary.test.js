import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { bus } from '../src/bus.js';
import { initialState, mulberry32, step } from '../src/sim/engine.js';
import { bowlBall } from '../src/sim/runner.js';
import { ballsSince } from '../src/store.js';
import { ballFacts, createCommentary, templateLine } from '../src/services/commentary.js';
import { isGrounded } from '../src/services/grounding.js';
import { resetDb, testPool } from './helpers.js';

let pool;
before(async () => {
  pool = await testPool();
});
after(() => pool.end());
beforeEach(() => resetDb(pool));

const quietLog = { warn() {}, error() {} };
const DOT = () => 0.1;
const llmSaying = (text, calls = []) => ({
  complete: async (args) => {
    calls.push(args);
    if (text instanceof Error) throw text;
    return text;
  },
});
const stored = async (seq) => (await pool.query('SELECT commentary, commentary_source FROM balls WHERE match_id = $1 AND seq = $2', ['demo', seq])).rows[0];
function captureMessages() {
  const seen = [];
  const on = (m) => seen.push(m);
  bus.on('message', on);
  return { seen, stop: () => bus.off('message', on) };
}
const makeService = (opts = {}) => createCommentary({ pool, model: 'fast', log: quietLog, notableOnly: false, perDay: 1000, ...opts });

describe('template fallback', () => {
  it('writes a single, non-empty line for every kind of ball, using only numbers from that ball', () => {
    const lines = new Set();
    for (let seed = 1; seed <= 25; seed++) {
      const rng = mulberry32(seed);
      let state = initialState();
      for (let i = 0; i < 130; i++) {
        const r = step(state, rng, { overs: 10 });
        state = r.state;
        for (const seq of [0, 1]) {
          const ball = { ...r.ball, seq, matchId: 'demo' };
          const line = templateLine(ball);
          assert.ok(line && !line.includes('\n') && line.length < 200, line);
          assert.ok(isGrounded(line, ballFacts(ball)), `ungrounded template: "${line}"`);
          if (ball.wicket) assert.ok(line.includes(ball.playerOut), line);
          lines.add(line.replace(/[A-Z][a-z]+ [A-Z][a-z]+/g, 'NAME').replace(/\d+/g, 'N'));
        }
      }
    }
    assert.ok(lines.size >= 12, `expected varied wording, got ${lines.size} shapes`);
  });
});

describe('commentary service', () => {
  it('uses the AI line when it is grounded in the ball, stores it, and announces it with the ball seq', async () => {
    const ball = await bowlBall(pool, 'demo', () => 0.75); // a four
    const calls = [];
    const service = makeService({ llm: llmSaying('  "FOUR! Aarav Sharma times that beautifully."  ', calls) });
    const cap = captureMessages();
    const out = await service.handleBall(ball);
    cap.stop();
    assert.deepEqual(out, { text: 'FOUR! Aarav Sharma times that beautifully.', source: 'ai' });
    assert.deepEqual(await stored(1), { commentary: out.text, commentary_source: 'ai' });
    assert.deepEqual(cap.seen.map((m) => m.message), [{ type: 'commentary', ballSeq: 1, text: out.text, source: 'ai' }]);
    // The AI only ever sees this one ball's data.
    assert.deepEqual(JSON.parse(calls[0].user), ballFacts(ball));
  });

  it('drops an AI line with an invented number and writes the template instead', async () => {
    const ball = await bowlBall(pool, 'demo', DOT);
    const out = await makeService({ llm: llmSaying('Rocket delivery at 147 kph!') }).handleBall(ball);
    assert.equal(out.source, 'template');
    assert.ok(isGrounded(out.text, ballFacts(ball)));
  });

  it('drops a multi-line or empty-looking AI answer', async () => {
    const ball = await bowlBall(pool, 'demo', DOT);
    assert.equal((await makeService({ llm: llmSaying('Line one.\nLine two.') }).handleBall(ball)).source, 'template');
    assert.equal((await makeService({ llm: llmSaying('"" ') }).handleBall(ball)).source, 'template');
  });

  it('falls back to the template when the AI fails, so every ball still gets a line', async () => {
    const ball = await bowlBall(pool, 'demo', DOT);
    const out = await makeService({ llm: llmSaying(new Error('HTTP 429')) }).handleBall(ball);
    assert.equal(out.source, 'template');
    assert.equal((await stored(1)).commentary_source, 'template');
  });

  it('works with no AI configured at all', async () => {
    const ball = await bowlBall(pool, 'demo', DOT);
    assert.equal((await makeService().handleBall(ball)).source, 'template');
  });

  it('does not call the AI when nobody is watching', async () => {
    const calls = [];
    const ball = await bowlBall(pool, 'demo', DOT);
    const out = await makeService({ llm: llmSaying('Nice leave.', calls), hasFans: () => false }).handleBall(ball);
    assert.equal(calls.length, 0);
    assert.equal(out.source, 'template');
  });

  it('stays inside a per-minute AI budget, then uses the template, then recovers', async () => {
    let t = 0;
    const calls = [];
    const service = makeService({ llm: llmSaying('Good shot.', calls), perMinute: 2, now: () => t });
    const sources = [];
    for (let i = 0; i < 4; i++) sources.push((await service.handleBall(await bowlBall(pool, 'demo', DOT))).source);
    assert.deepEqual(sources, ['ai', 'ai', 'template', 'template']);
    assert.equal(calls.length, 2);
    t = 61_000; // a minute later the budget is back
    assert.equal((await service.handleBall(await bowlBall(pool, 'demo', DOT))).source, 'ai');
  });

  it('spends the AI only on wickets and boundaries, and leaves quiet balls to the template', async () => {
    const calls = [];
    const service = makeService({ llm: llmSaying('Magnificent strike!', calls), notableOnly: true });
    const sources = [];
    for (const rng of [DOT, () => 0.5, () => 0.75, () => 0.84]) sources.push((await service.handleBall(await bowlBall(pool, 'demo', rng))).source);
    assert.deepEqual(sources, ['template', 'template', 'ai', 'ai']); // dot, single, four, six
    assert.equal(calls.length, 2);
  });

  it('stops using the AI for the rest of the day once the daily allowance is spent, then recovers', async () => {
    let t = 0;
    const calls = [];
    const service = makeService({ llm: llmSaying('Good length, defended.', calls), perDay: 2, perMinute: 100, notableOnly: false, now: () => t });
    const sources = [];
    for (let i = 0; i < 4; i++) sources.push((await service.handleBall(await bowlBall(pool, 'demo', DOT))).source);
    assert.deepEqual(sources, ['ai', 'ai', 'template', 'template']);
    assert.equal(calls.length, 2);
    t = 86_400_001; // a day later
    assert.equal((await service.handleBall(await bowlBall(pool, 'demo', DOT))).source, 'ai');
  });

  it('caps AI calls in flight: extra balls get the template immediately instead of queueing', async () => {
    const release = [];
    const calls = [];
    const llm = { complete: (args) => { calls.push(args); return new Promise((resolve) => release.push(() => resolve('Slow line.'))); } };
    const service = makeService({ llm, maxConcurrent: 2 });
    const balls = [];
    for (let i = 0; i < 4; i++) balls.push(await bowlBall(pool, 'demo', DOT));
    const all = balls.map((b) => service.handleBall(b));
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(calls.length, 2); // the other two did not wait for the AI
    assert.equal(service.inFlight, 2);
    release.forEach((r) => r());
    const sources = (await Promise.all(all)).map((o) => o.source);
    assert.deepEqual(sources.sort(), ['ai', 'ai', 'template', 'template']);
  });

  it('never delays a ball: a hung AI does not hold up bowling, and the line arrives later', async () => {
    const finishers = [];
    const llm = { complete: () => new Promise((resolve) => finishers.push(() => resolve('Late but lovely.'))) };
    const service = makeService({ llm });
    service.start();
    try {
      const started = Date.now();
      const ball = await bowlBall(pool, 'demo', DOT);
      const second = await bowlBall(pool, 'demo', DOT);
      assert.ok(Date.now() - started < 1000, 'bowling waited for the AI');
      assert.deepEqual([ball.seq, second.seq], [1, 2]);
      assert.equal((await ballsSince(pool, 'demo', 0)).length, 2); // both balls are already in the database
      assert.equal((await stored(1)).commentary, null); // commentary not here yet
      finishers.forEach((finish) => finish());
      for (let i = 0; i < 50 && !(await stored(1)).commentary; i++) await new Promise((r) => setTimeout(r, 20));
      assert.equal((await stored(1)).commentary, 'Late but lovely.');
    } finally {
      service.stop();
    }
  });

  it('puts stored commentary into the replayed ball', async () => {
    const ball = await bowlBall(pool, 'demo', DOT);
    await makeService().handleBall(ball);
    const [replayed] = await ballsSince(pool, 'demo', 0);
    assert.equal(replayed.commentary, templateLine(ball));
  });
});
