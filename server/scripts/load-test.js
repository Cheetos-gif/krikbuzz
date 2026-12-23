// Load and replay test against a running backend (local or the live link):
//
//   node scripts/load-test.js --api https://your-name.duckdns.org --clients 50 --seconds 40
//
// Phase 1  N fans connect and listen. For every ball we measure how long each fan took to receive it,
//          measured from the moment the server saved it (clock offset estimated, see below).
// Phase 2  Some fans are cut off, miss balls, reconnect with `since=<last seq>`, and we check they
//          received every missed ball exactly once, in order, and that the result equals the server's own list.
//
// Exit code 0 only if every ball reached every fan within the limit and no replay was wrong.
// Options: --ws wss://host/ws   --match demo   --limit-ms 1000   --reconnect 10   --offline-seconds 8
//          --insecure (accept a self-signed certificate)   --out ../docs/evidence/load-test.md
import { writeFileSync } from 'node:fs';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import WebSocket from 'ws';

const { values: o } = parseArgs({
  options: {
    api: { type: 'string', default: 'http://localhost:3000' },
    ws: { type: 'string' },
    match: { type: 'string', default: 'demo' },
    clients: { type: 'string', default: '50' },
    seconds: { type: 'string', default: '40' },
    'limit-ms': { type: 'string', default: '1000' },
    reconnect: { type: 'string', default: '10' },
    'offline-seconds': { type: 'string', default: '8' },
    insecure: { type: 'boolean', default: false },
    out: { type: 'string' },
  },
});
const API = o.api.replace(/\/+$/, '');
const WS = o.ws ?? `${API.replace(/^http/, 'ws')}/ws`;
const N = Number(o.clients);
const SECONDS = Number(o.seconds);
const LIMIT = Number(o['limit-ms']);
const RECONNECTERS = Math.min(Number(o.reconnect), N);
const OFFLINE_MS = Number(o['offline-seconds']) * 1000;
if (o.insecure) process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : NaN);
const getJson = async (path) => {
  const res = await fetch(API + path);
  if (!res.ok) throw new Error(`${path} -> HTTP ${res.status}`);
  return res.json();
};

// How far ahead of ours the server's clock is: ask for its time and take the round-trip midpoint.
// Uses the best (fastest) of several tries, which has the smallest error.
async function clockOffset() {
  let best = null;
  for (let i = 0; i < 7; i++) {
    const t0 = Date.now();
    const { serverTime } = await getJson('/api/health/details');
    const t1 = Date.now();
    if (!best || t1 - t0 < best.rtt) best = { rtt: t1 - t0, offset: serverTime - (t0 + t1) / 2 };
  }
  return best;
}

function openFan(sinceSeq = null) {
  const url = `${WS}?matchId=${o.match}${sinceSeq === null ? '' : `&since=${sinceSeq}`}`;
  const fan = { got: new Map(), openedAt: null, dupes: 0, ws: null, closed: false, closeCode: null, closedByUs: false };
  fan.ws = new WebSocket(url);
  fan.ready = new Promise((resolve) => {
    fan.ws.once('open', () => {
      fan.openedAt = Date.now();
      resolve(true);
    });
    fan.ws.once('error', () => resolve(false));
  });
  fan.ws.on('message', (data) => {
    const m = JSON.parse(data.toString());
    if (m.type !== 'ball') return;
    if (fan.got.has(m.seq)) fan.dupes += 1;
    else fan.got.set(m.seq, { at: Date.now(), createdAt: Date.parse(m.createdAt) });
  });
  fan.ws.on('close', (code) => {
    fan.closed = true;
    fan.closeCode = code;
  });
  return fan;
}

const report = [];
const say = (line = '') => {
  console.log(line);
  report.push(line);
};

async function main() {
  say('# Load and replay test');
  say();
  say(`- Target: ${API} (ws: ${WS})`);
  say(`- Run at: ${new Date().toISOString()}`);
  say(`- Fans: ${N}, listening for ${SECONDS} s. Limit: ${LIMIT} ms from saved to received.`);

  const health = await getJson('/api/health');
  if (health.status !== 'ok') throw new Error('health check failed');
  const clock = await clockOffset();
  say(`- Clock offset to the server: ${clock.offset.toFixed(1)} ms (round trip ${clock.rtt} ms, so about ±${(clock.rtt / 2).toFixed(1)} ms)`);

  // ---- Phase 1 -------------------------------------------------------------------------------------
  // This one process opens every socket and times every message. If ITS event loop is busy, it reads
  // messages late and the latency it reports is partly its own fault, so we measure that lag and print it.
  const loopLag = monitorEventLoopDelay({ resolution: 10 });
  loopLag.enable();
  const t0 = Date.now();
  const fans = Array.from({ length: N }, () => openFan());
  const opened = (await Promise.all(fans.map((f) => f.ready))).filter(Boolean).length;
  const connectMs = Date.now() - t0;
  say();
  say('## Phase 1: live delivery to every fan');
  say(`- Connected: **${opened} of ${N}** in ${connectMs} ms`);
  await sleep(SECONDS * 1000);

  // Only count balls that were broadcast while EVERY fan was connected.
  const lastOpen = Math.max(...fans.map((f) => f.openedAt ?? 0));
  const seen = new Set(fans.flatMap((f) => [...f.got.keys()]));
  const seqs = [...seen].sort((a, b) => a - b);
  const complete = [];
  const latencies = [];
  const spreads = [];
  let missing = 0;
  for (const seq of seqs) {
    const arrivals = fans.map((f) => f.got.get(seq));
    const created = arrivals.find(Boolean)?.createdAt;
    if (created - clock.offset < lastOpen) continue; // a ball from before everyone joined (server time -> our time)
    if (arrivals.some((a) => !a)) {
      missing += arrivals.filter((a) => !a).length;
      continue;
    }
    complete.push(seq);
    const times = arrivals.map((a) => a.at);
    spreads.push(Math.max(...times) - Math.min(...times));
    for (const a of arrivals) latencies.push(a.at + clock.offset - a.createdAt);
  }
  latencies.sort((a, b) => a - b);
  spreads.sort((a, b) => a - b);
  const dupes = fans.reduce((n, f) => n + f.dupes, 0);
  const gaps = fans.filter((f) => {
    const s = [...f.got.keys()].sort((a, b) => a - b);
    return s.some((v, i) => i && v !== s[i - 1] + 1);
  }).length;
  const slow = latencies.filter((l) => l > LIMIT).length;
  loopLag.disable();
  const droppedEarly = fans.filter((f) => f.closed);
  const codes = [...new Set(droppedEarly.map((f) => f.closeCode))].join(', ');

  say(`- Balls measured: ${complete.length} (each sent to ${opened} fans = ${latencies.length} deliveries)`);
  say(`- Fans that missed a ball they should have had: **${missing}** deliveries missing`);
  say(`- Duplicate deliveries: **${dupes}**. Fans with a gap in their sequence: **${gaps}**`);
  say(`- Saved-to-received latency: p50 ${pct(latencies, 50).toFixed(0)} ms, p95 ${pct(latencies, 95).toFixed(0)} ms, p99 ${pct(latencies, 99).toFixed(0)} ms, max ${latencies.at(-1)?.toFixed(0)} ms`);
  say(`- Deliveries over ${LIMIT} ms: **${slow}**`);
  say(`- Spread across fans for the same ball (first to last): median ${pct(spreads, 50)} ms, max ${spreads.at(-1)} ms`);
  say(`- Fans the server disconnected before the end of phase 1: **${droppedEarly.length}**${droppedEarly.length ? ` (close codes: ${codes})` : ''}`);
  say(`- The test program's own event-loop delay: p50 ${(loopLag.percentile(50) / 1e6).toFixed(0)} ms, p99 ${(loopLag.percentile(99) / 1e6).toFixed(0)} ms, max ${(loopLag.max / 1e6).toFixed(0)} ms. If this is large, the latencies above include the TEST machine's own lag, not only the server's.`);

  // ---- Phase 2 -------------------------------------------------------------------------------------
  say();
  say('## Phase 2: fans that lose their connection catch up');
  const group = fans.slice(0, RECONNECTERS);
  const lastSeen = group.map((f) => Math.max(...f.got.keys()));
  group.forEach((f) => f.ws.close());
  const stayers = fans.slice(RECONNECTERS);
  await sleep(OFFLINE_MS);

  const back = group.map((_, i) => openFan(lastSeen[i]));
  await Promise.all(back.map((f) => f.ready));
  await sleep(3500);

  const { balls: truth } = await getJson(`/api/matches/${o.match}/balls?since=${Math.min(...lastSeen)}&limit=500`);
  let wrong = 0;
  let missedTotal = 0;
  back.forEach((f, i) => {
    const got = [...f.got.keys()];
    // Newest ball the fan could be expected to have: whatever it received last, or newer.
    const upTo = Math.max(...got, lastSeen[i]);
    const expected = truth.filter((b) => b.seq > lastSeen[i] && b.seq <= upTo).map((b) => b.seq);
    const inOrder = got.every((s, j) => j === 0 || s > got[j - 1]);
    const exact = JSON.stringify(got.filter((s) => s <= upTo)) === JSON.stringify(expected);
    const startsRight = got.length === 0 || got[0] === lastSeen[i] + 1;
    missedTotal += expected.length;
    if (f.dupes || !inOrder || !exact || !startsRight) wrong += 1;
  });
  say(`- Fans cut off: ${RECONNECTERS} for ${OFFLINE_MS / 1000} s; together they missed ${missedTotal} balls`);
  say(`- After reconnecting with \`since=<last seq>\`: **${RECONNECTERS - wrong} of ${RECONNECTERS}** got every missed ball exactly once, in order, starting right after their last ball and matching the server's own list`);

  // The fans that stayed connected must be unaffected by the others leaving and returning.
  const stayerGaps = stayers.filter((f) => {
    const s = [...f.got.keys()].sort((a, b) => a - b);
    return f.dupes || s.some((v, i) => i && v !== s[i - 1] + 1);
  }).length;
  say(`- Fans that stayed connected throughout, with a gap or duplicate: **${stayerGaps}**`);

  fans.forEach((f) => f.ws.close());
  back.forEach((f) => f.ws.close());

  const pass = opened === N && droppedEarly.length === 0 && missing === 0 && dupes === 0 && gaps === 0 && slow === 0 && wrong === 0 && stayerGaps === 0 && complete.length >= 3;
  say();
  say(pass ? '**Result: PASS**' : '**Result: FAIL**');
  return pass;
}

let pass = false;
try {
  pass = await main();
} catch (err) {
  console.error('load test could not run:', err.message);
}
if (o.out) writeFileSync(new URL(o.out, `file://${process.cwd()}/`), `${report.join('\n')}\n`);
process.exit(pass ? 0 : 1);
