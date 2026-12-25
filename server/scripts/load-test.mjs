// 50-fan check for Krikbuzz Live. Needs Node 22+ and nothing installed.
// Run: node load-test.mjs https://api-krikbuzz.upayan.dev 50 60
// Arguments: API address, number of fans, seconds to measure.
//
// Ball delay is measured on this computer's clock only. A probe keeps asking the API for new balls.
// "slowest possible delay" = last fan's arrival minus the start of the last probe that did NOT have the ball.
// The true delay is smaller than that. "spread" = last fan's arrival minus first fan's.
const base = (process.argv[2] || 'https://api-krikbuzz.upayan.dev').replace(/\/$/, '');
const fans = Number(process.argv[3] || 50), secs = Number(process.argv[4] || 60);
const ws = base.replace(/^http/, 'ws'), sleep = ms => new Promise(r => setTimeout(r, ms));
const getBalls = async s => {
  const r = await fetch(`${base}/api/matches/demo/balls?since=${s}`);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return (await r.json()).balls;
};
const connect = since => {
  const c = { got: [], closed: 0 };
  c.ws = new WebSocket(`${ws}/ws?matchId=demo&since=${since}`);
  c.ready = new Promise((ok, no) => { c.ws.onopen = ok; c.ws.onerror = () => no(new Error('WebSocket failed to connect')); });
  c.ws.onmessage = e => { const m = JSON.parse(e.data); if (m.type === 'ball') c.got.push([m.seq, Date.now()]); };
  c.ws.onclose = () => c.closed++;
  return c;
};
const pct = (a, p) => a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))] : NaN;

const start = (await (await fetch(`${base}/api/matches/demo`)).json()).lastSeq;
const all = Array.from({ length: fans }, () => connect(start));
await Promise.all(all.map(c => c.ready));
console.log(`${fans} fans connected. Measuring for ${secs} s...`);
const from = Date.now() + 1000, end = from + secs * 1000, missingSince = new Map();
let last = start;
while (Date.now() < end) {
  const t = Date.now();
  try {
    const balls = await getBalls(last);
    if (balls.length) last = balls.at(-1).seq;
    missingSince.set(last + 1, t); // ball last+1 did not exist yet when this probe started
  } catch (e) { console.log('probe error:', e.message); }
  await sleep(100);
}
await sleep(3000);
let missing = 0, disorder = 0; const spread = [], delay = [];
for (const c of all) c.got.forEach((b, i) => { if (i && b[0] !== c.got[i - 1][0] + 1) disorder++; });
const seqs = [...new Set(all.flatMap(c => c.got.map(b => b[0])))].filter(s => {
  const t = Math.min(...all.map(c => c.got.find(b => b[0] === s)?.[1] ?? Infinity)); return t > from && t < end;
});
for (const s of seqs) {
  const at = all.map(c => c.got.find(b => b[0] === s)?.[1]).filter(Boolean);
  missing += fans - at.length; spread.push(Math.max(...at) - Math.min(...at));
  if (missingSince.has(s)) delay.push(Math.max(...at) - missingSince.get(s));
}
console.log(`balls: ${seqs.length}, missed deliveries: ${missing}, out of order: ${disorder}, dropped connections: ${all.filter(c => c.closed).length}`);
console.log(`spread first to last fan (ms): median ${pct(spread, .5)}, worst ${pct(spread, 1)}`);
console.log(`slowest possible delay to the last fan (ms): median ${pct(delay, .5)}, worst ${pct(delay, 1)}`);
all.forEach(c => c.ws.close());

const seq = seqs.at(-1); console.log('Reconnect test: away for 10 s...'); await sleep(10000);
const r = connect(seq); await r.ready; await sleep(5000); r.ws.close();
const ok = r.got.length > 1 && r.got.every((b, i) => b[0] === seq + 1 + i);
console.log(`reconnect: ${r.got.length} balls after seq ${seq}, ${ok ? 'PASS, in order with none missing' : 'FAIL'}`);
process.exit(ok && !missing && !disorder ? 0 : 1);
