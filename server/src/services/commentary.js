// One line of commentary for every ball.
//
//  - The ball is saved and pushed to fans FIRST. Commentary starts afterwards and can never delay a ball.
//  - Every ball gets a built-in TEMPLATE line at once, so a fan always sees one. An AI line, when there is one, REPLACES
//    it a moment later (the fan's screen swaps the text for the same ball).
//  - COMMENTARY_MODE decides when the AI is asked:
//      "over" (default)  one call for the whole finished over, so a free plan (about 100 requests a day per model)
//                        covers about 25 minutes of play a day instead of about 4 minutes
//      "ball"            one call per ball, for a paid plan
//  - Only while at least one fan is connected, only with the commentary models (never the ones Ask and moderation use),
//    inside a daily and a per-minute limit per model. A model that answers 429 is left alone until its reset time and the
//    next model is tried; after the last one, the template stays.
//  - An AI line is saved only if it passes checkLine (commentaryCheck.js): this ball's batter and bowler, this ball's
//    runs and wicket, and no other numbers. Anything else keeps the template.
//  - Counts of AI and template lines, and the reason for every template, are logged and available from stats().
import { bus } from '../bus.js';
import { createBudget } from '../ratelimit.js';
import { rowToBall } from '../store.js';
import { ballFacts, checkLine } from './commentaryCheck.js';

export { ballFacts };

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

// ---- what the AI is told --------------------------------------------------------------------------------------------
const RULES = `Use ONLY the facts you are given. Name the batter or the bowler. Say what happened (runs, wicket, extra) exactly as the facts say.
Never mention any other player, never write a number that is not in the facts, and never say wicket, out, bowled, caught, four or six unless the facts show it.
No hashtags, no emojis, no quotes.`;
// Facts-only prompts read like a scoreboard ("X makes 0 off Y"), so the style is spelled out. Style is all it changes:
// the checker (checkLine) is what decides whether a line is true.
const STYLE = `Sound like a radio commentator talking to fans on their phones: vivid, with some feeling, and different every time.
Do not start every line with the batter's name, do not repeat a phrase you already used in this reply, and never just list numbers.
A dot ball can be tight bowling, a leave, a defence or a beaten bat; a single can be a nudge, a push or a quick run.`;
const SYSTEM_BALL = `You are a lively radio cricket commentator on a live match app.
Write ONE punchy line (at most 20 words) about the ball described by the facts.
${STYLE}
${RULES}`;
const SYSTEM_OVER = `You are a lively radio cricket commentator on a live match app.
You get the facts of every delivery of one over, in order, as {"balls":[{"n":1,...},{"n":2,...}]}.
For EACH delivery write ONE punchy line (at most 20 words) about THAT delivery only, using only THAT delivery's own facts.
${STYLE}
${RULES}
Reply with ONLY a JSON list with one object per delivery, using the n you were given: [{"n":1,"line":"..."},{"n":2,"line":"..."}]`;
export const PROMPTS = { ball: SYSTEM_BALL, over: SYSTEM_OVER };

// gpt-oss models spend part of their answer budget "thinking". Asking for little thinking keeps the reply fast and short.
const extraFor = (model) => (/gpt-oss/i.test(model) ? { reasoning_effort: 'low' } : {});

// The list of lines from an over call. Accepts a bare JSON list, a code-fenced one, or text around it.
function parseBatch(text) {
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  if (start < 0 || end <= start) return null;
  try {
    const list = JSON.parse(text.slice(start, end + 1));
    if (!Array.isArray(list)) return null;
    const byN = new Map();
    for (const item of list) {
      if (item && Number.isInteger(item.n) && typeof item.line === 'string' && !byN.has(item.n)) byN.set(item.n, item.line);
    }
    return byN;
  } catch {
    return null;
  }
}

const MAX_BATCH = 14; // deliveries sent in one over call; an over has 6 legal balls plus wides and no-balls
const isOverEnd = (ball) => (ball.legal && ball.legalBalls % 6 === 0) || ball.inningsEnd;

export function createCommentary({
  pool,
  llm = null,
  models = [], // the commentary models, in the order to try them (see LLM_MODEL_COMMENTARY)
  mode = 'over', // "over" or "ball" (see COMMENTARY_MODE)
  hasFans = () => true,
  perMinute = mode === 'ball' ? 40 : 10, // AI calls per minute, PER MODEL
  perDay = mode === 'ball' ? 2000 : 90, // AI calls per day, PER MODEL
  maxConcurrent = 3, // AI calls in flight; past this, extra balls keep their template at once
  timeoutMs = mode === 'ball' ? 6000 : 20_000,
  summaryEveryMs = 60_000,
  log = console,
  now = Date.now,
}) {
  const budgets = new Map(models.map((m) => [m, createBudget({ perMinute, perDay, now })]));
  const blockedUntil = new Map(); // model -> when it may be tried again after a 429
  const modelStats = Object.fromEntries(models.map((m) => [m, { calls: 0, ok: 0, rateLimited: 0 }]));
  let lines = { ai: 0, template: 0 };
  let skipped = {};
  let reported = { ai: 0, template: 0 }; // what the last summary already said
  let inFlight = 0;
  let stopListening = null;
  let summaryTimer = null;
  const aiPossible = () => Boolean(llm) && models.length > 0;

  // ---- storing and announcing ----------------------------------------------------------------------------------
  // `ballSeq`, not `seq`: only ball messages carry `seq`, so a client watching the ball sequence never sees a
  // commentary frame repeat a number it has already counted. A second message for the same ball replaces the first.
  async function save(ball, text, source) {
    await pool.query('UPDATE balls SET commentary = $3, commentary_source = $4 WHERE match_id = $1 AND seq = $2', [ball.matchId, ball.seq, text, source]);
    bus.emit('message', { matchId: ball.matchId, message: { type: 'commentary', ballSeq: ball.seq, text, source } });
  }

  const countAi = () => {
    lines.ai += 1;
  };
  const countTemplate = (reason) => {
    lines.template += 1;
    skipped[reason] = (skipped[reason] ?? 0) + 1;
    return reason;
  };

  // ---- one call, down the model chain ----------------------------------------------------------------------------
  async function callModels({ system, user, maxTokens }) {
    let reason = 'ai-error';
    for (const model of models) {
      if ((blockedUntil.get(model) ?? 0) > now()) {
        reason = 'rate-limited';
        continue;
      }
      const budget = budgets.get(model);
      if (!budget.take()) {
        reason = `budget-${budget.blockedBy()}`;
        continue;
      }
      modelStats[model].calls += 1;
      try {
        const text = await llm.complete({ model, system, user, maxTokens, temperature: 0.8, timeoutMs, extra: extraFor(model) });
        modelStats[model].ok += 1;
        return { ok: true, text, model };
      } catch (err) {
        if (err.status === 429) {
          // Too many requests: leave this model alone until it says it has reset, and try the next one right now.
          const until = now() + (err.retryAfterMs ?? 300_000);
          blockedUntil.set(model, until);
          modelStats[model].rateLimited += 1;
          log.warn?.(`commentary: ${model} is rate limited (HTTP 429), not trying it again until ${new Date(until).toISOString()}`);
          reason = 'rate-limited';
          continue;
        }
        // Anything else (a timeout, a server error): no point asking a second model, keep the template.
        log.warn?.(`commentary: ${model} failed (${err.message}), keeping the template`);
        return { ok: false, reason: 'ai-error' };
      }
    }
    return { ok: false, reason };
  }

  // ---- asking the AI for some balls, and keeping only the lines that are true ----------------------------------------
  // Returns one outcome per ball: { seq, source, text, reason? }.
  async function aiFor(balls) {
    const keep = (ball, reason) => ({ seq: ball.seq, source: 'template', text: null, reason: countTemplate(reason) });
    if (!aiPossible()) return balls.map((b) => keep(b, 'no-ai-configured'));
    if (!hasFans(balls[0].matchId)) return balls.map((b) => keep(b, 'no-fans'));
    if (inFlight >= maxConcurrent) return balls.map((b) => keep(b, 'busy'));

    let batch = balls;
    const extra = [];
    if (mode === 'over' && balls.length > MAX_BATCH) {
      batch = balls.slice(-MAX_BATCH);
      extra.push(...balls.slice(0, -MAX_BATCH).map((b) => keep(b, 'over-too-long')));
    }
    const over = mode === 'over';
    const user = over ? JSON.stringify({ balls: batch.map((b, i) => ({ n: i + 1, ...ballFacts(b) })) }) : JSON.stringify(ballFacts(batch[0]));

    inFlight += 1;
    let result;
    try {
      result = await callModels({ system: over ? SYSTEM_OVER : SYSTEM_BALL, user, maxTokens: over ? 1500 : 500 });
    } finally {
      inFlight -= 1;
    }
    if (!result.ok) return [...extra, ...batch.map((b) => keep(b, result.reason))];

    let candidates;
    if (over) {
      const byN = parseBatch(result.text);
      if (!byN) {
        log.warn?.(`commentary: ${result.model} did not answer with the list of lines, keeping the templates for this over`);
        return [...extra, ...batch.map((b) => keep(b, 'bad-reply'))];
      }
      candidates = batch.map((_, i) => byN.get(i + 1));
    } else {
      candidates = [result.text];
    }

    const outcomes = [];
    for (let i = 0; i < batch.length; i++) {
      const ball = batch[i];
      if (candidates[i] === undefined) {
        outcomes.push(keep(ball, 'missing-line'));
        continue;
      }
      const verdict = checkLine(candidates[i], ball);
      if (!verdict.ok) {
        log.warn?.(`commentary: dropped an AI line for ball ${ball.seq} (${verdict.reason}): ${String(candidates[i]).slice(0, 120)}`);
        outcomes.push(keep(ball, `invalid-line:${verdict.reason}`));
        continue;
      }
      await save(ball, verdict.line, 'ai');
      countAi();
      outcomes.push({ seq: ball.seq, source: 'ai', text: verdict.line });
    }
    return [...extra, ...outcomes];
  }

  // The deliveries of the over this ball belongs to, oldest first (wides and no-balls included).
  async function loadOver(ball) {
    const { rows } = await pool.query(
      'SELECT * FROM balls WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_no = $4 ORDER BY seq',
      [ball.matchId, ball.cycle, ball.innings, ball.over],
    );
    return rows.map(rowToBall);
  }

  // What happens after the template is shown. Never throws.
  async function settle(ball) {
    try {
      if (!aiPossible()) return aiFor([ball]);
      if (mode === 'ball') return await aiFor([ball]);
      if (!isOverEnd(ball)) return []; // the AI is asked for the whole over once it is finished
      return await aiFor(await loadOver(ball));
    } catch (err) {
      log.error?.('commentary failed', err);
      return [];
    }
  }

  // Writes and announces the template line, then returns at once. `done` resolves when the AI step for this ball has
  // finished (immediately for a ball in the middle of an over, in "over" mode), with one outcome per ball it decided.
  async function handleBall(ball) {
    const text = templateLine(ball);
    await save(ball, text, 'template');
    return { text, source: 'template', done: settle(ball) };
  }

  // ---- what the log and the stats say --------------------------------------------------------------------------------
  function stats() {
    return {
      mode,
      lines: { ...lines },
      skipped: { ...skipped },
      inFlight,
      models: Object.fromEntries(
        models.map((m) => [m, { ...modelStats[m], pausedUntil: (blockedUntil.get(m) ?? 0) > now() ? new Date(blockedUntil.get(m)).toISOString() : null }]),
      ),
    };
  }

  // One plain line: how many AI and template lines since the last one, and why the templates. Silent if nothing happened.
  function logSummary() {
    const ai = lines.ai - reported.ai;
    const template = lines.template - reported.template;
    if (ai === 0 && template === 0) return;
    reported = { ...lines };
    const why = Object.entries(skipped).map(([reason, n]) => `${reason}: ${n}`).join(', ');
    const paused = models.filter((m) => (blockedUntil.get(m) ?? 0) > now()).map((m) => `${m} paused until ${new Date(blockedUntil.get(m)).toISOString()}`);
    log.log?.(
      `commentary (${mode} mode): ${ai} AI lines, ${template} template lines since the last report. Total ${lines.ai} AI, ${lines.template} template.` +
        (why ? ` Template because (totals) ${why}.` : '') +
        (paused.length ? ` ${paused.join('; ')}.` : ''),
    );
  }

  return {
    handleBall,
    stats,
    logSummary,
    get inFlight() {
      return inFlight;
    },
    // Listen for saved balls. setImmediate hands the work off, so the ball path is never held up.
    start() {
      const onBall = (ball) => setImmediate(() => handleBall(ball).then((out) => out.done).catch((err) => log.error?.('commentary failed', err)));
      bus.on('ball', onBall);
      stopListening = () => bus.off('ball', onBall);
      summaryTimer = setInterval(logSummary, summaryEveryMs);
      summaryTimer.unref?.();
    },
    stop() {
      stopListening?.();
      clearInterval(summaryTimer);
      for (const b of budgets.values()) b.stop();
    },
  };
}
