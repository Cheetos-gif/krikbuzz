// A fake Groq for tests. It is a real HTTP server on 127.0.0.1 that speaks the same protocol as Groq's
// OpenAI-compatible API (POST /v1/chat/completions), so the real client code (src/services/llm.js) runs unchanged
// and NOTHING reaches the internet or spends the real daily allowance.
//
//   const groq = await startFakeGroq();
//   const llm = createLlm({ baseUrl: groq.baseUrl, apiKey: 'test' });
//   groq.model('openai/gpt-oss-20b', { status: 429, retryAfter: 120 });   // that model now answers "too many requests"
//   groq.requests                                                        // every request seen, in order
//   groq.count('openai/gpt-oss-20b')                                     // how many for one model
//
// By default every model answers with a line that is TRUE to the ball it is given (it starts with "Booth view:" so a
// test can tell it from a built-in template line). A model can be told to answer something else on purpose.
import http from 'node:http';

// A truthful line for one ball's facts (the same facts the server sends: see ballFacts in commentaryCheck.js).
export function truthfulLine(facts) {
  const score = facts.score;
  const who = facts.batter;
  let text;
  if (facts.wicket) text = `Out! ${facts.batterOut} departs, ${facts.wicketKind}, off ${facts.bowler}. ${score}.`;
  else if (facts.extraType === 'wide') text = `Wide from ${facts.bowler}. ${score}.`;
  else if (facts.extraType === 'noball') text = `No-ball from ${facts.bowler}. ${score}.`;
  else if (facts.extraType === 'legbye') text = `Leg bye off the pads of ${who}. ${score}.`;
  else if (facts.runsOffTheBat === 6) text = `${who} sends ${facts.bowler} for a six. ${score}.`;
  else if (facts.runsOffTheBat === 4) text = `${who} finds the boundary off ${facts.bowler}, four. ${score}.`;
  else if (facts.runsOffTheBat === 1) text = `${who} takes a single off ${facts.bowler}. ${score}.`;
  else if (facts.runsOffTheBat === 0) text = `${facts.bowler} keeps ${who} quiet with a dot ball. ${score}.`;
  else text = `${who} takes ${facts.runsOffTheBat} off ${facts.bowler}. ${score}.`;
  return `Booth view: ${text}`;
}

// The reply for a request, when a model has no special behaviour.
function defaultReply(user) {
  const parsed = JSON.parse(user);
  if (Array.isArray(parsed.balls)) {
    return JSON.stringify(parsed.balls.map(({ n, ...facts }) => ({ n, line: truthfulLine(facts) })));
  }
  return truthfulLine(parsed);
}

export async function startFakeGroq() {
  const requests = [];
  const behaviours = new Map(); // model -> { status, retryAfter, resetRequests, delayMs, reply, hang }
  const waiting = []; // requests being held open on purpose

  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) {
      res.writeHead(404, { 'content-type': 'application/json' }).end('{"error":"not found"}');
      return;
    }
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', async () => {
      const body = JSON.parse(raw);
      const system = body.messages.find((m) => m.role === 'system')?.content ?? '';
      const user = body.messages.find((m) => m.role === 'user')?.content ?? '';
      requests.push({ model: body.model, system, user, body, at: Date.now(), authorization: req.headers.authorization });
      const b = behaviours.get(body.model) ?? {};
      if (b.delayMs) await new Promise((r) => setTimeout(r, b.delayMs));
      if (b.hang) await new Promise((release) => waiting.push(release));
      if (b.status && b.status !== 200) {
        const headers = { 'content-type': 'application/json' };
        if (b.retryAfter !== undefined) headers['retry-after'] = String(b.retryAfter);
        if (b.resetRequests) headers['x-ratelimit-reset-requests'] = b.resetRequests;
        res.writeHead(b.status, headers).end(JSON.stringify({ error: { message: `fake ${b.status}` } }));
        return;
      }
      let content;
      try {
        content = b.reply ? b.reply({ user, system, body }) : defaultReply(user);
      } catch (err) {
        res.writeHead(500).end(JSON.stringify({ error: { message: err.message } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ choices: [{ message: { content } }], usage: { total_tokens: 100 } }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    baseUrl: `http://127.0.0.1:${server.address().port}/v1`,
    requests,
    count: (model) => requests.filter((r) => r.model === model).length,
    models: () => [...new Set(requests.map((r) => r.model))],
    // Change how a model behaves from now on. Pass {} to go back to normal.
    model(name, behaviour) {
      behaviours.set(name, behaviour);
    },
    release: () => waiting.splice(0).forEach((r) => r()), // let held-open requests finish
    reset: () => {
      requests.length = 0;
      behaviours.clear();
    },
    async close() {
      waiting.splice(0).forEach((r) => r());
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
