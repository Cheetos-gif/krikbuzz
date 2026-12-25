import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import { LlmError, createLlm } from '../src/services/llm.js';
import { checkLine } from '../src/services/commentaryCheck.js';
import { startFakeGroq } from './fakeGroq.js';
import './helpers.js'; // installs the network guard, exactly as every other test file does

let groq;
before(async () => {
  groq = await startFakeGroq();
});
after(() => groq.close());
beforeEach(() => groq.reset());

describe('tests cannot spend the real AI allowance', () => {
  it('a request to the real Groq address is refused before it leaves this computer', async () => {
    await assert.rejects(fetch('https://api.groq.com/openai/v1/chat/completions', { method: 'POST' }), /tests must not use the real network.*api\.groq\.com/);
  });
  it('so is any other outside address, however it is written', async () => {
    await assert.rejects(fetch('https://example.com/'), /real network/);
    await assert.rejects(fetch(new URL('https://api.groq.com/openai/v1/models')), /real network/);
    await assert.rejects(fetch(new Request('https://api.groq.com/openai/v1/models')), /real network/);
  });
  it('this computer is allowed, which is what the fake needs', async () => {
    const res = await fetch(`${groq.baseUrl}/nothing-here`);
    assert.equal(res.status, 404);
  });
  it('the real client, with no fetch of its own, is stopped too', async () => {
    const llm = createLlm({ baseUrl: 'https://api.groq.com/openai/v1', apiKey: 'must-not-be-sent' });
    await assert.rejects(llm.complete({ model: 'm', user: 'hi' }), /real network/);
  });
});

describe('the fake Groq', () => {
  const facts = { over: '3.2', battingTeam: 'Mumbai Mavericks', batter: 'Aarav Sharma', nonStriker: 'Rohan Iyer', bowler: 'Harsh Balaji', runsOffTheBat: 4, extras: 0, extraType: null, totalRunsOnThisBall: 4, legalDelivery: true, wicket: false, wicketKind: null, batterOut: null, score: '28/1', target: null, inningsOver: false };
  const llm = () => createLlm({ baseUrl: groq.baseUrl, apiKey: 'test' });

  it('answers one ball with a line that is true to it, and records the request', async () => {
    const text = await llm().complete({ model: 'm1', system: 'sys', user: JSON.stringify(facts) });
    assert.match(text, /^Booth view: /);
    assert.equal(groq.requests.length, 1);
    assert.equal(groq.requests[0].model, 'm1');
    assert.equal(groq.requests[0].authorization, 'Bearer test');
  });

  it('every line it writes passes the same check the server applies', async () => {
    const ball = { battingTeam: 'a', batter: facts.batter, nonStriker: facts.nonStriker, bowler: facts.bowler, batRuns: 4, extras: 0, extraType: null, runs: 4, legal: true, wicket: false, wicketKind: null, playerOut: null, scoreRuns: 28, scoreWickets: 1, legalBalls: 20, target: null, inningsEnd: false };
    const text = await llm().complete({ model: 'm1', user: JSON.stringify(facts) });
    assert.equal(checkLine(text, ball).ok, true, text);
  });

  it('answers a whole over at once when given several balls', async () => {
    const user = JSON.stringify({ balls: [{ n: 1, ...facts }, { n: 2, ...facts, runsOffTheBat: 0, runs: 0, totalRunsOnThisBall: 0 }] });
    const parsed = JSON.parse(await llm().complete({ model: 'm1', user }));
    assert.deepEqual(parsed.map((p) => p.n), [1, 2]);
  });

  it('can answer 429 with a Retry-After, per model, and the client turns it into an LlmError', async () => {
    groq.model('limited', { status: 429, retryAfter: 90 });
    await assert.rejects(llm().complete({ model: 'limited', user: JSON.stringify(facts) }), (err) => err instanceof LlmError && err.status === 429 && err.retryAfterMs === 90_000);
    assert.match(await llm().complete({ model: 'other', user: JSON.stringify(facts) }), /^Booth view/); // others unaffected
  });

  it('counts requests per model', async () => {
    await llm().complete({ model: 'a', user: JSON.stringify(facts) });
    await llm().complete({ model: 'a', user: JSON.stringify(facts) });
    await llm().complete({ model: 'b', user: JSON.stringify(facts) });
    assert.equal(groq.count('a'), 2);
    assert.equal(groq.count('b'), 1);
    assert.deepEqual(groq.models().sort(), ['a', 'b']);
  });
});
