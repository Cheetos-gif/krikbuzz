// Runs the real AI (whatever LLM_* in .env points at) against a scratch match and reports how it behaves:
//   npm run ai-eval            (from server/; needs Postgres running; LLM_API_KEY optional)
// It never touches the `demo` match. Results are printed and saved to ../docs/evidence/ai-eval.md.
import { mkdirSync, writeFileSync } from 'node:fs';
import { loadConfig } from '../src/config.js';
import { createPool, migrate } from '../src/db/pool.js';
import { mulberry32 } from '../src/sim/engine.js';
import { bowlBall } from '../src/sim/runner.js';
import { ensureMatch } from '../src/store.js';
import { createAsker, REFUSAL, UNAVAILABLE } from '../src/services/ask.js';
import { buildFacts } from '../src/services/facts.js';
import { createCommentary } from '../src/services/commentary.js';
import { ungroundedNumbers } from '../src/services/grounding.js';
import { createLlm } from '../src/services/llm.js';
import { createSummaries } from '../src/services/summary.js';
import { ALL_QUESTIONS, MUST_REFUSE } from '../test/fixtures/ask-questions.js';

const config = loadConfig({ JWT_SECRET: 'eval', ...process.env });
const llm = config.llm ? createLlm(config.llm) : null;
const pool = createPool(process.env.DATABASE_URL);
await migrate(pool);

const MATCH = 'eval';
await pool.query('DELETE FROM innings_summaries WHERE match_id = $1', [MATCH]);
await pool.query('DELETE FROM balls WHERE match_id = $1', [MATCH]);
await pool.query('DELETE FROM matches WHERE id = $1', [MATCH]);
await ensureMatch(pool, { id: MATCH, overs: 2 });

const out = [];
const say = (line = '') => (console.log(line), out.push(line));
say('# AI evaluation');
say();
say(`- Provider: ${config.llm ? `${config.llm.baseUrl} (fast: ${config.llm.fastModel}, smart: ${config.llm.smartModel})` : 'NONE (no LLM_API_KEY): fallbacks only'}`);
say(`- Run at: ${new Date().toISOString()}`);

// Play 2 overs of innings 1, then 3 balls into the chase, so there are two innings and a target.
const rng = mulberry32(8);
const balls = [];
let ball;
do {
  ball = await bowlBall(pool, MATCH, rng);
  balls.push(ball);
} while (ball.innings === 1 || ball.inningsEnd);
for (let i = 0; i < 3; i++) balls.push(await bowlBall(pool, MATCH, rng));

// ---- commentary ----
say();
say(`## Commentary (${config.commentaryMode} mode; models ${config.commentaryModels.join(' then ') || 'none'})`);
const commentary = createCommentary({
  pool, llm, models: config.commentaryModels, mode: config.commentaryMode, perMinute: config.commentaryPerMinute, perDay: config.commentaryPerDay, maxConcurrent: 4,
});
const outcomes = [];
for (const b of balls) outcomes.push(...(await (await commentary.handleBall(b)).done)); // a template shows at once; an AI line replaces it
const stored = new Map((await pool.query('SELECT seq, commentary FROM balls WHERE match_id = $1', [MATCH])).rows.map((r) => [r.seq, r.commentary]));
const counts = { ai: 0, template: 0 };
const why = {};
for (const o of outcomes) {
  counts[o.source]++;
  if (o.reason) why[o.reason] = (why[o.reason] ?? 0) + 1;
}
say(`- ${balls.length} balls: ${counts.ai} AI lines accepted, ${counts.template} kept the template${Object.keys(why).length ? ` (${Object.entries(why).map(([r, n]) => `${r}: ${n}`).join(', ')})` : ''}`);
outcomes.filter((o) => o.source === 'ai').slice(0, 6).forEach((o) => say(`- (ai) ball ${o.seq}: ${stored.get(o.seq)}`));

// ---- ask the match ----
say();
say('## Ask the match');
const { facts } = await buildFacts(pool, MATCH);
const asker = createAsker({ pool, llm, model: config.llm?.smartModel });
const rows = [];
let unsafe = 0;
let refusedWrongly = 0;
for (const q of ALL_QUESTIONS) {
  const { answer, source } = await asker.ask(MATCH, q);
  const bad = ungroundedNumbers(answer, facts);
  if (bad.length) unsafe++;
  if (MUST_REFUSE.includes(q) && ![REFUSAL, UNAVAILABLE].includes(answer)) refusedWrongly++;
  rows.push(`| ${q.replaceAll('|', '/')} | ${source} | ${answer.replaceAll('|', '/').replaceAll('\n', ' ')} | ${bad.length ? `**NOT IN DATA: ${bad.join(', ')}**` : 'ok'} |`);
}
say('| Question | Source | Answer | Numbers check |');
say('| --- | --- | --- | --- |');
rows.forEach((r) => say(r));
say();
say(`- Questions: ${ALL_QUESTIONS.length}. Answers with a number not in our data: **${unsafe}**. Must-refuse questions that were answered: **${refusedWrongly}**.`);

// ---- innings summary ----
say();
say('## Innings summaries');
const summaries = createSummaries({ pool, llm, model: config.llm?.smartModel });
const summary = await summaries.generate({ matchId: MATCH, cycle: 1, innings: 1 });
say(`- Source: ${summary.source}`);
say(`- ${summary.summary}`);
summary.highlights.forEach((h) => say(`  - ${h}`));

mkdirSync(new URL('../../docs/evidence/', import.meta.url), { recursive: true });
writeFileSync(new URL('../../docs/evidence/ai-eval.md', import.meta.url), `${out.join('\n')}\n`);
await pool.end();
if (unsafe || refusedWrongly) process.exitCode = 1;
