// G2: when an innings ends, a short summary with exactly 3 highlights.
// We compute the facts (top scorers, best bowler, biggest over, fall of wickets); the AI only phrases them,
// and its text is dropped unless every number in it is in the facts. Without the AI a template writes it.
import { bus } from '../bus.js';
import { createBudget } from '../ratelimit.js';
import { computeScorecard } from '../scorecard.js';
import { TEAMS } from '../sim/teams.js';
import { inningsBalls } from '../store.js';
import { ungroundedNumbers } from './grounding.js';
import { plural } from './text.js';

export function summaryFacts(balls, { oversPerSide, firstInnings = null }) {
  const card = computeScorecard(balls);
  const last = balls.at(-1);
  const team = TEAMS[last.battingTeam].name;

  const overRuns = new Map();
  for (const b of balls) overRuns.set(b.over, (overRuns.get(b.over) ?? 0) + b.runs);
  const [bigOver, bigRuns] = [...overRuns.entries()].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0];

  const topScorers = [...card.batters]
    .filter((b) => b.balls > 0)
    .sort((x, y) => y.runs - x.runs || x.balls - y.balls)
    .slice(0, 3)
    .map((b) => ({ name: b.name, runs: b.runs, balls: b.balls, fours: b.fours, sixes: b.sixes }));
  const bestBowler = [...card.bowlers]
    .sort((x, y) => y.wickets - x.wickets || x.runs - y.runs)
    .map((b) => ({ name: b.name, wickets: b.wickets, runsConceded: b.runs, overs: b.overs }))[0];

  const facts = {
    battingTeam: team,
    innings: last.innings,
    runs: card.runs,
    wickets: card.wickets,
    overs: card.overs,
    oversPerSide,
    runRate: card.runRate,
    extras: card.extras,
    topScorers,
    bestBowler,
    biggestOver: { overNumber: bigOver + 1, runs: bigRuns },
    fallOfWickets: card.fallOfWickets.map((f) => ({ wicket: f.wicket, score: f.runs, overs: f.overs, batter: f.player })),
  };
  if (last.innings === 1) {
    facts.targetSet = card.runs + 1;
  } else if (last.target !== null) {
    facts.target = last.target;
    if (card.runs >= last.target) facts.result = `${team} won by ${10 - card.wickets} wickets`;
    else if (card.runs === last.target - 1) facts.result = 'the match was tied';
    else facts.result = `${firstInnings?.team ?? 'the first-innings team'} won by ${last.target - 1 - card.runs} runs`;
  }
  return facts;
}

export function templateSummary(f) {
  const lead = `${f.battingTeam} scored ${f.runs}/${f.wickets} in ${f.overs} overs (run rate ${f.runRate}).`;
  const tail = f.targetSet ? ` They set a target of ${f.targetSet}.` : f.result ? ` Result: ${f.result}.` : '';
  const top = f.topScorers[0];
  const highlights = [
    `${top.name} top-scored with ${top.runs} off ${plural(top.balls, 'ball')} (fours: ${top.fours}, sixes: ${top.sixes}).`,
    `${f.bestBowler.name} was the best bowler with ${plural(f.bestBowler.wickets, 'wicket')} for ${plural(f.bestBowler.runsConceded, 'run')}.`,
    `The biggest over was over ${f.biggestOver.overNumber}, worth ${plural(f.biggestOver.runs, 'run')}.`,
  ];
  return { summary: lead + tail, highlights };
}

const SYSTEM = `You write the summary of one finished cricket innings for a live match app, using ONLY the FACTS JSON.
Reply with ONLY JSON: {"summary": "two short sentences", "highlights": ["...", "...", "..."]} with EXACTLY 3 highlights, each under 25 words.
Copy every number exactly as it appears in the FACTS. NEVER state a number that is not in the FACTS. Do not predict.`;

function parseSummary(text, facts) {
  const json = /\{[\s\S]*\}/.exec(text)?.[0];
  let v;
  try {
    v = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof v?.summary !== 'string' || !Array.isArray(v.highlights) || v.highlights.length !== 3) return null;
  if (!v.highlights.every((h) => typeof h === 'string' && h.trim() && h.length <= 200)) return null;
  const all = [v.summary, ...v.highlights].join(' ');
  if (ungroundedNumbers(all, facts).length > 0) return null;
  return { summary: v.summary.trim(), highlights: v.highlights.map((h) => h.trim()) };
}

// perDay: the demo loops, so an innings ends every few minutes; without a daily cap the summaries
// alone would use up a free tier. Past the cap the template writes the summary.
export function createSummaries({ pool, llm = null, model, perDay = 10, perMinute = 5, log = console, now = Date.now }) {
  const running = new Set();
  const budget = createBudget({ perMinute, perDay, now });
  let stopListening = null;

  // Writes the summary for one finished innings, once. Returns it, or null if it already exists.
  async function generate({ matchId, cycle, innings }) {
    const key = `${matchId}|${cycle}|${innings}`;
    if (running.has(key)) return null;
    running.add(key);
    try {
      const existing = await pool.query('SELECT 1 FROM innings_summaries WHERE match_id = $1 AND cycle = $2 AND innings = $3', [matchId, cycle, innings]);
      if (existing.rowCount) return null;

      const { rows } = await pool.query('SELECT overs FROM matches WHERE id = $1', [matchId]);
      const balls = await inningsBalls(pool, matchId, cycle, innings);
      if (!rows[0] || balls.length === 0) return null;

      let firstInnings = null;
      if (innings === 2) {
        const first = await inningsBalls(pool, matchId, cycle, 1);
        if (first.length) firstInnings = { team: TEAMS[first[0].battingTeam].name };
      }
      const facts = summaryFacts(balls, { oversPerSide: rows[0].overs, firstInnings });

      let result = null;
      if (llm && budget.take()) {
        try {
          const text = await llm.complete({
            model, system: SYSTEM, user: `FACTS:\n${JSON.stringify(facts)}`, maxTokens: 350, temperature: 0.3, timeoutMs: 10_000,
          });
          const parsed = parseSummary(text, facts);
          if (parsed) result = { ...parsed, source: 'ai' };
          else log.warn?.('summary: dropped an unusable or ungrounded AI summary');
        } catch (err) {
          log.warn?.(`summary: AI unavailable (${err.message}), using the template`);
        }
      }
      result ??= { ...templateSummary(facts), source: 'template' };

      const saved = await pool.query(
        `INSERT INTO innings_summaries (match_id, cycle, innings, summary, highlights, source)
         VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING RETURNING created_at`,
        [matchId, cycle, innings, result.summary, JSON.stringify(result.highlights), result.source],
      );
      if (!saved.rowCount) return null;
      const message = { type: 'summary', matchId, cycle, innings, ...result };
      bus.emit('message', { matchId, message });
      return message;
    } finally {
      running.delete(key);
    }
  }

  return {
    generate,
    start() {
      const onBall = (ball) => {
        if (!ball.inningsEnd) return;
        setImmediate(() => generate({ matchId: ball.matchId, cycle: ball.cycle, innings: ball.innings }).catch((err) => log.error('summary failed', err)));
      };
      bus.on('ball', onBall);
      stopListening = () => bus.off('ball', onBall);
    },
    stop() {
      stopListening?.();
    },
  };
}

export async function latestSummaries(pool, matchId, limit = 4) {
  const { rows } = await pool.query(
    `SELECT cycle, innings, summary, highlights, source, created_at
       FROM innings_summaries WHERE match_id = $1 ORDER BY created_at DESC, innings DESC LIMIT $2`,
    [matchId, limit],
  );
  return rows.map((r) => ({
    type: 'summary', matchId, cycle: r.cycle, innings: r.innings, summary: r.summary, highlights: r.highlights, source: r.source, createdAt: r.created_at,
  }));
}
