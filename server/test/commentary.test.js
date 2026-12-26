import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { bus } from '../src/bus.js';
import { initialState, mulberry32, step } from '../src/sim/engine.js';
import { bowlBall } from '../src/sim/runner.js';
import { ballsSince } from '../src/store.js';
import { ballFacts, createCommentary, templateLine } from '../src/services/commentary.js';
import { isGrounded } from '../src/services/grounding.js';
import { createLlm } from '../src/services/llm.js';
import { startFakeGroq } from './fakeGroq.js';
import { resetDb, testPool } from './helpers.js';

let pool;
let groq;
before(async () => {
  pool = await testPool();
  groq = await startFakeGroq();
});
after(async () => {
  await groq.close();
  await pool.end();
});
beforeEach(async () => {
  groq.reset();
  await resetDb(pool);
});

const PRIMARY = 'openai/gpt-oss-20b';
const FALLBACK = 'openai/gpt-oss-120b';
// Outcomes, by the random number the engine is given.
const DOT = () => 0.1;
const SINGLE = () => 0.5;
const FOUR = () => 0.75;
const SIX = () => 0.84;
const WICKET = () => 0.9;
const WIDE = () => 0.94;

const logs = [];
const log = { log: (m) => logs.push(`log: ${m}`), warn: (m) => logs.push(`warn: ${m}`), error: (m) => logs.push(`error: ${m}`) };
beforeEach(() => (logs.length = 0));

const llm = () => createLlm({ baseUrl: groq.baseUrl, apiKey: 'test-key' });
const make = (opts = {}) =>
  createCommentary({ pool, llm: llm(), models: [PRIMARY, FALLBACK], mode: 'over', perMinute: 1000, perDay: 1000, timeoutMs: 3000, log, ...opts });

const stored = async (seq) => (await pool.query('SELECT commentary, commentary_source FROM balls WHERE match_id = $1 AND seq = $2', ['demo', seq])).rows[0];
const sources = async () => (await pool.query("SELECT commentary_source AS s FROM balls WHERE match_id = 'demo' ORDER BY seq")).rows.map((r) => r.s);
function captureMessages() {
  const seen = [];
  const on = (m) => seen.push(m);
  bus.on('message', on);
  return { seen, stop: () => bus.off('message', on) };
}
// Bowl these outcomes one after another, handing each ball to the service as the simulator would.
async function play(service, outcomes) {
  const results = [];
  for (const rng of outcomes) {
    const ball = await bowlBall(pool, 'demo', rng);
    results.push({ ball, out: await service.handleBall(ball) });
  }
  return results;
}
const overOf = (rng = DOT) => [rng, rng, rng, rng, rng, rng];
const finish = (results) => results.at(-1).out.done;
const isAi = (text) => text.startsWith('Booth view:');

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

describe('"over" mode: one call for the whole finished over', () => {
  it('shows the template for every ball at once, then replaces the whole over with ONE AI call after the sixth ball', async () => {
    const cap = captureMessages();
    const service = make();
    const results = [];
    // Hold the fake AI's reply open, so the "template first" checks on the sixth ball do not race the reply. The real
    // order is: template saved and announced at once, AI line replaces it later. Nothing below is relaxed.
    groq.model(PRIMARY, { hang: true });
    for (const rng of [DOT, SINGLE, FOUR, SIX, DOT, DOT]) {
      const ball = await bowlBall(pool, 'demo', rng);
      const out = await service.handleBall(ball);
      results.push({ ball, out });
      assert.equal(out.source, 'template');
      assert.equal(out.text, templateLine(ball));
      assert.deepEqual(await stored(ball.seq), { commentary: out.text, commentary_source: 'template' });
      if (results.length < 6) {
        await out.done;
        assert.equal(groq.requests.length, 0, 'no AI call until the over is over');
      }
    }
    while (groq.requests.length < 1) await new Promise((r) => setTimeout(r, 5)); // the one call has arrived and is being held
    groq.release();
    const outcomes = await finish(results);
    cap.stop();

    assert.equal(groq.requests.length, 1, 'exactly one call for six balls');
    assert.equal(groq.requests[0].model, PRIMARY);
    assert.deepEqual(outcomes.map((o) => o.source), Array(6).fill('ai'));
    const sent = JSON.parse(groq.requests[0].user);
    assert.deepEqual(sent.balls.map((b) => b.n), [1, 2, 3, 4, 5, 6]);
    assert.deepEqual(sent.balls.map(({ n, ...facts }) => facts), results.map((r) => ballFacts(r.ball)), 'the AI sees exactly each ball\'s own data');
    assert.equal(groq.requests[0].body.reasoning_effort, 'low');
    assert.ok(groq.requests[0].body.max_tokens >= 800, 'room for the model to think and write several lines');

    for (const { ball } of results) {
      const row = await stored(ball.seq);
      assert.equal(row.commentary_source, 'ai');
      assert.ok(isAi(row.commentary), row.commentary);
    }
    // 6 template announcements first (instantly), then 6 AI ones that replace them.
    const seen = cap.seen.map((m) => m.message);
    assert.deepEqual(seen.slice(0, 6).map((m) => m.source), Array(6).fill('template'));
    assert.deepEqual(seen.slice(6).map((m) => m.source), Array(6).fill('ai'));
    assert.deepEqual(seen.slice(6).map((m) => m.ballSeq), results.map((r) => r.ball.seq));
  });

  it('a wide or a no-ball does not end the over: all seven deliveries go in the same call', async () => {
    const service = make();
    const results = await play(service, [DOT, WIDE, DOT, DOT, DOT, DOT, DOT]);
    await finish(results);
    assert.equal(groq.requests.length, 1);
    assert.equal(JSON.parse(groq.requests[0].user).balls.length, 7);
    assert.deepEqual(await sources(), Array(7).fill('ai'));
  });

  it('a wicket in the over is described as a wicket', async () => {
    const results = await play(make(), [DOT, WICKET, DOT, DOT, DOT, DOT]);
    await finish(results);
    assert.match((await stored(results[1].ball.seq)).commentary, /Out! .* departs, run out/);
  });

  it('an innings that ends part-way through an over still gets its lines', async () => {
    const service = make();
    const results = await play(service, [DOT, DOT, DOT]);
    const last = { ...results[2].ball, inningsEnd: true };
    const out = await service.handleBall(last); // the same row again, flagged as the last ball of the innings
    const outcomes = await out.done;
    assert.equal(outcomes.length, 3);
    assert.equal(groq.requests.length, 1);
  });

  it('keeps the template for a line that fails the check, and uses the AI for the rest of the over', async () => {
    groq.model(PRIMARY, {
      reply: ({ user }) => {
        const balls = JSON.parse(user).balls;
        return JSON.stringify(
          balls
            .filter((b) => b.n !== 3) // no line at all for ball 3
            .map((b) => ({ n: b.n, line: b.n === 2 ? 'Yash Deshmukh watches on and nobody scores.' : 'Booth view: ' + `${b.bowler} keeps ${b.batter} quiet with a dot ball. ${b.score}.` })),
        );
      },
    });
    const service = make();
    const results = await play(service, overOf());
    const outcomes = await finish(results);
    assert.deepEqual(outcomes.map((o) => o.source), ['ai', 'template', 'template', 'ai', 'ai', 'ai']);
    assert.equal((await stored(results[1].ball.seq)).commentary, templateLine(results[1].ball));
    assert.deepEqual(service.stats().skipped, { 'invalid-line:wrong-name': 1, 'missing-line': 1 });
    assert.match(logs.join('\n'), /warn: commentary: dropped an AI line for ball \d+ \(wrong-name\)/);
  });

  it('a reply that is not the JSON list leaves the whole over on templates, and says so', async () => {
    groq.model(PRIMARY, { reply: () => 'Here are your lines! Great over, all of them.' });
    const service = make();
    const outcomes = await finish(await play(service, overOf()));
    assert.deepEqual(outcomes.map((o) => o.source), Array(6).fill('template'));
    assert.equal(service.stats().skipped['bad-reply'], 6);
    assert.deepEqual(await sources(), Array(6).fill('template'));
  });

  it('accepts the list wrapped in a code fence, as models often write it', async () => {
    groq.model(PRIMARY, {
      reply: ({ user }) => '```json\n' + JSON.stringify(JSON.parse(user).balls.map((b) => ({ n: b.n, line: `Booth view: ${b.bowler} keeps ${b.batter} quiet with a dot ball. ${b.score}.` }))) + '\n```',
    });
    assert.deepEqual((await finish(await play(make(), overOf()))).map((o) => o.source), Array(6).fill('ai'));
  });

  it('ignores a line for a ball number it was never given, and a second line for the same ball', async () => {
    groq.model(PRIMARY, {
      reply: ({ user }) => {
        const lines = JSON.parse(user).balls.map((b) => ({ n: b.n, line: `Booth view: ${b.bowler} keeps ${b.batter} quiet with a dot ball. ${b.score}.` }));
        return JSON.stringify([{ n: 99, line: 'Booth view: nonsense' }, ...lines, { n: 1, line: 'Booth view: a second line for ball one' }]);
      },
    });
    const results = await play(make(), overOf());
    await finish(results);
    assert.match((await stored(results[0].ball.seq)).commentary, /keeps .* quiet with a dot ball/);
  });
});

describe('"ball" mode: one call per ball', () => {
  const ballMode = (opts) => make({ mode: 'ball', ...opts });

  it('every ball qualifies, quiet ones too: each gets its own call and its line replaces the template', async () => {
    const cap = captureMessages();
    const service = ballMode();
    const results = [];
    for (const rng of [DOT, SINGLE, WIDE, FOUR, SIX, WICKET, DOT]) {
      const ball = await bowlBall(pool, 'demo', rng);
      const out = await service.handleBall(ball);
      assert.equal(out.source, 'template', 'the template is there at once');
      assert.equal((await out.done)[0].source, 'ai');
      results.push({ ball, out });
    }
    cap.stop();
    assert.equal(groq.requests.length, 7, 'one call per ball, dots included');
    results.forEach(({ ball }, i) => assert.deepEqual(JSON.parse(groq.requests[i].user), ballFacts(ball), 'only that ball\'s data'));
    assert.deepEqual(await sources(), Array(7).fill('ai'));
    // per ball: the template message first, then the AI message that replaces it
    assert.deepEqual(cap.seen.map((m) => m.message.source), ['template', 'ai', 'template', 'ai', 'template', 'ai', 'template', 'ai', 'template', 'ai', 'template', 'ai', 'template', 'ai']);
    assert.equal(groq.requests[0].body.max_tokens >= 300, true);
  });

  it('a line that fails the check leaves that ball on its template', async () => {
    groq.model(PRIMARY, { reply: () => 'Booth view: Smashed for a six by somebody!' });
    const service = ballMode();
    const [{ out }] = await play(service, [SINGLE]);
    const [outcome] = await out.done;
    assert.equal(outcome.source, 'template');
    assert.equal(outcome.reason, 'invalid-line:no-name');
    assert.equal(service.stats().skipped['invalid-line:no-name'], 1);
  });
});

describe('only while somebody is watching', () => {
  it('makes no AI call, in either mode, when nobody is connected, and says why', async () => {
    for (const mode of ['over', 'ball']) {
      groq.reset();
      await resetDb(pool);
      const service = make({ mode, hasFans: () => false });
      const results = await play(service, overOf());
      await finish(results);
      await Promise.all(results.map((r) => r.out.done));
      assert.equal(groq.requests.length, 0, `${mode} mode`);
      assert.equal(service.stats().skipped['no-fans'], 6, `${mode} mode`);
      assert.deepEqual(await sources(), Array(6).fill('template'));
    }
  });

  it('starts using the AI again as soon as a fan connects', async () => {
    let fans = false;
    const service = make({ hasFans: () => fans });
    await finish(await play(service, overOf()));
    assert.equal(groq.requests.length, 0);
    fans = true;
    await finish(await play(service, overOf()));
    assert.equal(groq.requests.length, 1);
    assert.deepEqual((await sources()).map((s) => s), [...Array(6).fill('template'), ...Array(6).fill('ai')]);
  });

  it('asks the hub about the right match', async () => {
    const asked = [];
    await finish(await play(make({ hasFans: (id) => (asked.push(id), true) }), overOf()));
    assert.deepEqual([...new Set(asked)], ['demo']);
  });
});

describe('the model chain and 429', () => {
  let t;
  beforeEach(() => (t = 0));
  const clocked = (opts) => make({ now: () => t, ...opts });

  it('a 429 from the first model sends the same call to the second, and the first is left alone until its reset time', async () => {
    groq.model(PRIMARY, { status: 429, retryAfter: 120 });
    const service = clocked();
    await finish(await play(service, overOf())); // over 1
    assert.deepEqual([groq.count(PRIMARY), groq.count(FALLBACK)], [1, 1]);
    assert.deepEqual(await sources(), Array(6).fill('ai'), 'the second model wrote the lines');
    assert.match(logs.join('\n'), new RegExp(`warn: commentary: ${PRIMARY} is rate limited .*not trying it again until 1970-01-01T00:02:00`));

    t = 60_000; // still before the reset
    await finish(await play(service, overOf())); // over 2
    assert.deepEqual([groq.count(PRIMARY), groq.count(FALLBACK)], [1, 2], 'the first model was not tried again');

    t = 119_999;
    await finish(await play(service, overOf())); // over 3
    assert.equal(groq.count(PRIMARY), 1, 'not one millisecond early');

    t = 120_001; // reset time has passed, and the model is well again
    groq.model(PRIMARY, {});
    await finish(await play(service, overOf())); // over 4
    assert.deepEqual([groq.count(PRIMARY), groq.count(FALLBACK)], [2, 3]);
  });

  it('when both models answer 429 the over keeps its templates, and neither is tried again before its own reset', async () => {
    groq.model(PRIMARY, { status: 429, retryAfter: 30 });
    groq.model(FALLBACK, { status: 429, retryAfter: 600 });
    const service = clocked();
    const outcomes = await finish(await play(service, overOf()));
    assert.deepEqual(outcomes.map((o) => o.reason), Array(6).fill('rate-limited'));
    assert.deepEqual(await sources(), Array(6).fill('template'));
    assert.deepEqual([groq.count(PRIMARY), groq.count(FALLBACK)], [1, 1]);

    t = 31_000; // the first model is allowed again, the second is not
    groq.model(PRIMARY, {});
    await finish(await play(service, overOf()));
    assert.deepEqual([groq.count(PRIMARY), groq.count(FALLBACK)], [2, 1]);
    assert.equal((await sources()).filter((s) => s === 'ai').length, 6);
  });

  it('the reset time comes from the provider\'s own header when there is no Retry-After', async () => {
    groq.model(PRIMARY, { status: 429, resetRequests: '18h14m24s' });
    const service = clocked();
    await finish(await play(service, overOf()));
    t = 17 * 3_600_000; // 17 hours later: still blocked
    await finish(await play(service, overOf()));
    assert.equal(groq.count(PRIMARY), 1);
    t = 18 * 3_600_000 + 15 * 60_000;
    groq.model(PRIMARY, {});
    await finish(await play(service, overOf()));
    assert.equal(groq.count(PRIMARY), 2);
    assert.equal(service.stats().models[PRIMARY].rateLimited, 1);
  });

  it('any other failure goes straight to the template: the second model is for 429 only', async () => {
    groq.model(PRIMARY, { status: 500 });
    const service = make();
    const outcomes = await finish(await play(service, overOf()));
    assert.deepEqual(outcomes.map((o) => o.reason), Array(6).fill('ai-error'));
    assert.equal(groq.count(FALLBACK), 0);
    assert.match(logs.join('\n'), /warn: commentary: openai\/gpt-oss-20b failed \(LLM request failed: HTTP 500\)/);
  });

  it('a model that takes too long is given up on, and the ball was never waiting for it', async () => {
    groq.model(PRIMARY, { hang: true });
    const service = make({ timeoutMs: 150 });
    const started = Date.now();
    const results = await play(service, overOf());
    const outcomes = await finish(results);
    assert.deepEqual(outcomes.map((o) => o.reason), Array(6).fill('ai-error'));
    assert.deepEqual(await sources(), Array(6).fill('template'));
    assert.ok(Date.now() - started < 3000);
  });

  it('with no models at all (every one was dropped as clashing with Ask), it stays on templates', async () => {
    const service = make({ models: [] });
    const results = await play(service, overOf());
    const outcomes = (await Promise.all(results.map((r) => r.out.done))).flat();
    assert.deepEqual(outcomes.map((o) => o.reason), Array(6).fill('no-ai-configured'));
    assert.equal(groq.requests.length, 0);
  });

  it('with no AI configured at all, every ball is a template and nothing is called', async () => {
    const service = make({ llm: null });
    const results = await play(service, overOf());
    await Promise.all(results.map((r) => r.out.done));
    assert.equal(groq.requests.length, 0);
    assert.equal(service.stats().skipped['no-ai-configured'], 6);
  });
});

describe('daily and per-minute limits, per model', () => {
  let t;
  beforeEach(() => (t = 0));
  const clocked = (opts) => make({ now: () => t, ...opts });

  it('a daily limit of 2 per model: the first model, then the second, then templates, then a new day', async () => {
    const service = clocked({ perDay: 2 });
    for (let over = 1; over <= 4; over++) await finish(await play(service, overOf()));
    assert.deepEqual([groq.count(PRIMARY), groq.count(FALLBACK)], [2, 2]);
    const fifth = await finish(await play(service, overOf()));
    assert.deepEqual(fifth.map((o) => o.reason), Array(6).fill('budget-day'));
    assert.equal(groq.requests.length, 4, 'no call is made once both are used up');
    t = 86_400_001;
    await finish(await play(service, overOf()));
    assert.equal(groq.count(PRIMARY), 3);
  });

  it('a per-minute limit of 1 per model works the same way, and recovers after a minute', async () => {
    const service = clocked({ perMinute: 1 });
    await finish(await play(service, overOf()));
    await finish(await play(service, overOf()));
    const third = await finish(await play(service, overOf()));
    assert.deepEqual(third.map((o) => o.reason), Array(6).fill('budget-minute'));
    assert.deepEqual([groq.count(PRIMARY), groq.count(FALLBACK)], [1, 1]);
    t = 61_000;
    await finish(await play(service, overOf()));
    assert.equal(groq.count(PRIMARY), 2);
  });

  it('a limit of 0 means the AI is never used', async () => {
    await finish(await play(clocked({ perDay: 0 }), overOf()));
    assert.equal(groq.requests.length, 0);
  });

  it('only ever calls the commentary models, so the model Ask and moderation rely on is never touched', async () => {
    const service = make();
    for (let i = 0; i < 3; i++) await finish(await play(service, overOf()));
    groq.model(PRIMARY, { status: 429, retryAfter: 60 });
    await finish(await play(service, overOf()));
    assert.ok(groq.models().every((m) => [PRIMARY, FALLBACK].includes(m)), groq.models().join(', '));
    assert.ok(!groq.models().includes('qwen/qwen3.8-27b'));
  });

  it('ball mode has its own, bigger limits and still stops at them', async () => {
    const service = make({ mode: 'ball', perDay: 3, models: [PRIMARY] });
    const results = await play(service, overOf());
    const outcomes = (await Promise.all(results.map((r) => r.out.done))).flat();
    assert.deepEqual(outcomes.map((o) => o.source), ['ai', 'ai', 'ai', 'template', 'template', 'template']);
    assert.equal(outcomes[3].reason, 'budget-day');
    assert.equal(groq.count(PRIMARY), 3);
  });
});

describe('never holding up a ball', () => {
  it('a hung AI does not delay bowling, and the lines arrive later', async () => {
    groq.model(PRIMARY, { hang: true });
    const service = make({ timeoutMs: 10_000 });
    service.start();
    try {
      const started = Date.now();
      const balls = [];
      for (let i = 0; i < 6; i++) balls.push(await bowlBall(pool, 'demo', DOT));
      assert.ok(Date.now() - started < 1500, 'bowling waited for the AI');
      assert.equal((await ballsSince(pool, 'demo', 0)).length, 6, 'all six balls are in the database');
      for (let i = 0; i < 100 && groq.requests.length === 0; i++) await new Promise((r) => setTimeout(r, 20));
      assert.equal(groq.requests.length, 1, 'the over was sent to the AI');
      assert.deepEqual(await sources(), Array(6).fill('template'), 'the templates were already there');
      groq.model(PRIMARY, {});
      groq.release();
      for (let i = 0; i < 100 && (await sources()).includes('template'); i++) await new Promise((r) => setTimeout(r, 20));
      assert.deepEqual(await sources(), Array(6).fill('ai'));
    } finally {
      service.stop();
    }
  });

  it('caps AI calls in flight: extra balls keep their template at once instead of queueing', async () => {
    groq.model(PRIMARY, { hang: true });
    const service = make({ mode: 'ball', maxConcurrent: 2, timeoutMs: 10_000 });
    const results = await play(service, [DOT, DOT, DOT, DOT]);
    for (let i = 0; i < 100 && groq.requests.length < 2; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(groq.requests.length, 2);
    assert.equal(service.inFlight, 2);
    const extra = await Promise.all(results.slice(2).map((r) => r.out.done));
    assert.deepEqual(extra.flat().map((o) => o.reason), ['busy', 'busy']);
    groq.release();
    const first = await Promise.all(results.slice(0, 2).map((r) => r.out.done));
    assert.deepEqual(first.flat().map((o) => o.source), ['ai', 'ai']);
  });

  it('through the live ball announcements: bowl an over and the AI lines turn up on their own', async () => {
    const service = make();
    service.start();
    try {
      for (let i = 0; i < 6; i++) await bowlBall(pool, 'demo', i === 2 ? FOUR : DOT);
      for (let i = 0; i < 150 && (await sources()).filter((s) => s === 'ai').length < 6; i++) await new Promise((r) => setTimeout(r, 20));
      assert.deepEqual(await sources(), Array(6).fill('ai'));
    } finally {
      service.stop();
    }
  });

  it('stops listening when stopped', async () => {
    const service = make();
    service.start();
    service.stop();
    await bowlBall(pool, 'demo', DOT);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal((await stored(1)).commentary, null);
  });
});

describe('what the log and the stats say', () => {
  it('counts AI lines and template lines, with the reason for each template', async () => {
    groq.model(PRIMARY, { status: 500 });
    const service = make();
    await finish(await play(service, overOf()));
    groq.model(PRIMARY, {});
    await finish(await play(service, overOf()));
    const s = service.stats();
    assert.equal(s.mode, 'over');
    assert.deepEqual(s.lines, { ai: 6, template: 6 });
    assert.deepEqual(s.skipped, { 'ai-error': 6 });
    assert.equal(s.models[PRIMARY].calls, 2);
    assert.equal(s.models[PRIMARY].ok, 1);
  });

  it('a summary line says how many AI and template lines, in plain words, with the reasons and the paused models', async () => {
    groq.model(PRIMARY, { status: 429, retryAfter: 600 });
    groq.model(FALLBACK, { status: 429, retryAfter: 600 });
    const service = make();
    await finish(await play(service, overOf()));
    service.logSummary();
    const line = logs.filter((l) => l.startsWith('log: commentary')).at(-1);
    assert.match(line, /commentary \(over mode\): 0 AI lines, 6 template lines/);
    assert.match(line, /rate-limited: 6/);
    assert.match(line, /openai\/gpt-oss-20b paused until \d{4}-\d\d-\d\dT/);
  });

  it('says nothing when nothing happened since the last summary', () => {
    const service = make();
    service.logSummary();
    assert.deepEqual(logs, []);
  });

  it('never writes the API key anywhere in the log', async () => {
    groq.model(PRIMARY, { status: 500 });
    const service = make();
    await finish(await play(service, overOf()));
    service.logSummary();
    assert.ok(!logs.join('\n').includes('test-key'));
  });
});

describe('storage', () => {
  it('puts stored commentary into the replayed ball: the template first, the AI line once it has replaced it', async () => {
    const service = make();
    const first5 = await play(service, [DOT, DOT, DOT, DOT, DOT]);
    const [early] = await ballsSince(pool, 'demo', 0);
    assert.equal(early.commentary, templateLine(first5[0].ball), 'the over is not finished, so the template is what a replay shows');
    const results = await play(service, [DOT]); // the sixth ball finishes the over
    await finish(results);
    const [replayed] = await ballsSince(pool, 'demo', 0);
    assert.ok(isAi(replayed.commentary));
  });
});
