// One line of commentary for every ball.
//  - The ball is saved and pushed to fans FIRST. Commentary starts afterwards and can never delay a ball.
//  - The AI sees only that ball's data. Its line is dropped unless every number in it is in that data.
//  - Slow, rate-limited, over budget, nobody watching, or down: a built-in template writes the line instead,
//    so every ball still gets one.
import { bus } from '../bus.js';
import { formatOvers } from '../scorecard.js';
import { createBudget } from '../ratelimit.js';
import { TEAMS } from '../sim/teams.js';
import { isGrounded } from './grounding.js';

// Everything the AI (and the number check) is allowed to know about a ball.
export function ballFacts(ball) {
  return {
    over: formatOvers(ball.legalBalls),
    battingTeam: TEAMS[ball.battingTeam].name,
    batter: ball.batter,
    nonStriker: ball.nonStriker,
    bowler: ball.bowler,
    runsOffTheBat: ball.batRuns,
    extras: ball.extras,
    extraType: ball.extraType,
    totalRunsOnThisBall: ball.runs,
    legalDelivery: ball.legal,
    wicket: ball.wicket,
    wicketKind: ball.wicketKind,
    batterOut: ball.playerOut,
    score: `${ball.scoreRuns}/${ball.scoreWickets}`,
    target: ball.target,
    inningsOver: ball.inningsEnd,
  };
}

const pick = (options, seq) => options[seq % options.length];

// Plain-English fallback. Only uses numbers from the ball itself (a test checks this for every outcome).
export function templateLine(ball) {
  const { batter, bowler, seq } = ball;
  const score = `${ball.scoreRuns}/${ball.scoreWickets}`;
  const kind = ball.wicketKind;

  if (ball.wicket) {
    const how = kind === 'run out' ? 'run out' : kind === 'lbw' ? 'trapped lbw' : kind;
    return pick(
      [
        `OUT! ${ball.playerOut} is ${how}, and ${bowler} has the wicket. ${score}.`,
        `Gone! ${bowler} strikes: ${ball.playerOut} ${how}. ${score}.`,
      ],
      seq,
    );
  }
  if (ball.extraType === 'wide') return pick([`Wide from ${bowler}, an extra run. ${score}.`, `${bowler} strays down the leg side: wide. ${score}.`], seq);
  if (ball.extraType === 'noball') {
    return ball.batRuns > 0
      ? `No-ball from ${bowler}, and ${batter} makes it count with ${ball.batRuns}. ${score}.`
      : `No-ball from ${bowler}, one extra. ${score}.`;
  }
  if (ball.extraType === 'legbye') return `Leg bye off the pads of ${batter}. ${score}.`;

  switch (ball.batRuns) {
    case 6:
      return pick([`SIX! ${batter} launches ${bowler} into the stands. ${score}.`, `Massive hit from ${batter}, that is SIX. ${score}.`], seq);
    case 4:
      return pick([`FOUR! ${batter} finds the gap off ${bowler}. ${score}.`, `Cracked to the boundary by ${batter}, FOUR. ${score}.`], seq);
    case 3:
      return `${batter} pushes hard and gets 3. ${score}.`;
    case 2:
      return pick([`${batter} works it away for 2. ${score}.`, `Two runs for ${batter}, good running. ${score}.`], seq);
    case 1:
      return pick([`${batter} nudges a single off ${bowler}. ${score}.`, `Quick single for ${batter}. ${score}.`], seq);
    default:
      return pick([`Dot ball. ${bowler} keeps ${batter} quiet. ${score}.`, `${batter} defends, no run. ${score}.`], seq);
  }
}

const SYSTEM = `You are a lively cricket commentator on a live match app.
Write ONE short line (at most 20 words) about the ball described by the facts.
Use ONLY the facts. NEVER state a number that is not in the facts. No hashtags, no emojis, no quotes.`;

// Accept only a single plain line that is grounded in the ball's data.
function usableLine(text, facts) {
  const line = text.replace(/^["'\s]+|["'\s]+$/g, '');
  if (!line || line.length > 200 || /\n/.test(line)) return null;
  return isGrounded(line, facts) ? line : null;
}

// Only wickets, fours and sixes are worth an AI call; a dot ball reads fine from the template.
const isNotable = (ball) => ball.wicket || ball.batRuns >= 4;

export function createCommentary({
  pool,
  llm = null,
  model,
  hasFans = () => true,
  perMinute = 20, // AI calls per minute; a burst guard
  perDay = 25, // AI calls per day; the free tier allows ~100 per model, shared with other features
  notableOnly = true, // spend the AI on wickets and boundaries; the template covers quiet balls
  maxConcurrent = 3, // AI calls in flight; past this, extra balls use the template at once
  timeoutMs = 4000,
  log = console,
  now = Date.now,
}) {
  const budget = createBudget({ perMinute, perDay, now });
  const isWorthTheAi = (ball) => !notableOnly || isNotable(ball);
  let inFlight = 0;
  let stopListening = null;

  async function lineFor(ball) {
    const facts = ballFacts(ball);
    if (llm && isWorthTheAi(ball) && hasFans(ball.matchId) && inFlight < maxConcurrent && budget.take()) {
      inFlight++;
      try {
        const text = await llm.complete({
          model, system: SYSTEM, user: JSON.stringify(facts), maxTokens: 60, temperature: 0.8, timeoutMs,
        });
        const line = usableLine(text, facts);
        if (line) return { text: line, source: 'ai' };
        log.warn?.(`commentary: dropped an ungrounded AI line for ball ${ball.seq}`);
      } catch (err) {
        log.warn?.(`commentary: AI unavailable for ball ${ball.seq} (${err.message}), using the template`);
      } finally {
        inFlight--;
      }
    }
    return { text: templateLine(ball), source: 'template' };
  }

  // Writes, stores and announces the line for one ball.
  async function handleBall(ball) {
    const { text, source } = await lineFor(ball);
    await pool.query('UPDATE balls SET commentary = $3, commentary_source = $4 WHERE match_id = $1 AND seq = $2', [
      ball.matchId, ball.seq, text, source,
    ]);
    // `ballSeq`, not `seq`: only ball messages carry `seq`, so a client watching the ball sequence
    // never sees a commentary frame repeat a number it has already counted.
    bus.emit('message', { matchId: ball.matchId, message: { type: 'commentary', ballSeq: ball.seq, text, source } });
    return { text, source };
  }

  return {
    handleBall,
    get inFlight() {
      return inFlight;
    },
    // Listen for saved balls. setImmediate hands the work off, so the ball path is never held up.
    start() {
      const onBall = (ball) => setImmediate(() => handleBall(ball).catch((err) => log.error('commentary failed', err)));
      bus.on('ball', onBall);
      stopListening = () => bus.off('ball', onBall);
    },
    stop() {
      stopListening?.();
    },
  };
}
