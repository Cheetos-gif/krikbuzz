// The ball-by-ball feed as a list of things to draw, newest first:
//   { kind: 'ball', ball, newest }        one delivery, a chip on the red line
//   { kind: 'chapter', ... }              a finished over, a giant numeral, just above that over's balls
//   { kind: 'innings', title, detail }    where an innings (or the next match) began
// Pure: no React, no clock. The 80 balls in memory can span two innings or even two matches (the demo loops), so
// balls are grouped by cycle, innings and over, never by over alone.
import { overNumber, teamName } from './format.js';
import { pointsFor } from './scoring.js';

const sameOver = (a, b) => a.cycle === b.cycle && a.innings === b.innings && a.over === b.over;

// A delivery is the first of its over when no legal ball of that over came before it. `legalBalls` counts the
// legal balls AFTER this delivery, so take off this one if it was legal.
const isFirstOfOver = (b) => b.legalBalls - (b.legal ? 1 : 0) === 6 * b.over;

// An over is finished by its sixth legal ball, or by the innings ending part-way through it (all out, or the chase won).
const isFinished = (group) => group.some((b) => (b.legal && b.ballInOver === 6) || b.inningsEnd);

// `picks`: the fan's predictions, each { cycle, innings, over, bucket, points }. `points` is the server's verdict and wins;
// it is null until the server has scored the over, and then the rule above gives the same answer.
export function feedOf(balls, { match, picks = [] } = {}) {
  const groups = [];
  for (const b of balls) {
    const last = groups.at(-1);
    if (last && sameOver(last[0], b)) last.push(b);
    else groups.push([b]);
  }

  const newestSeq = balls.at(-1)?.seq;
  const items = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const group = groups[i];
    const first = group[0];
    const last = group.at(-1);

    // A chapter needs every ball of the over, so that its runs and wickets are right. The oldest group may have been
    // cut off by the 80-ball window; every later group starts where the one before it ended.
    if (isFinished(group) && (i > 0 || isFirstOfOver(first))) {
      const runs = group.reduce((sum, b) => sum + b.runs, 0);
      const pick = picks.find((p) => p.cycle === first.cycle && p.innings === first.innings && p.over === first.over);
      const points = pick ? (pick.points ?? pointsFor(pick.bucket, runs)) : null;
      items.push({
        kind: 'chapter',
        key: `c${first.cycle}-${first.innings}-${first.over}`,
        number: overNumber(first.over),
        runs,
        wickets: group.filter((b) => b.wicket).length,
        score: `${last.scoreRuns}/${last.scoreWickets}`,
        points: points > 0 ? points : null,
        bucket: pick?.bucket ?? null,
        right: points === 10,
      });
    }
    for (let j = group.length - 1; j >= 0; j--) {
      items.push({ kind: 'ball', key: `b${group[j].seq}`, ball: group[j], newest: group[j].seq === newestSeq });
    }

    // Where this innings began: shown under its first balls, above the older innings' balls.
    const before = groups[i - 1]?.[0];
    if (before && (before.cycle !== first.cycle || before.innings !== first.innings)) {
      const target = first.target === null || first.target === undefined ? '' : `, target ${first.target}`;
      items.push({
        kind: 'innings',
        key: `i${first.cycle}-${first.innings}`,
        title: before.cycle !== first.cycle ? 'New match' : `Innings ${first.innings}`,
        detail: `${teamName(match, first.battingTeam)} batting${target}`,
      });
    }
  }
  return items;
}

// The fan's picks, remembered across innings so that a chapter can still say "+10 points" after the innings has changed
// (the server only lists the current innings). Pure: returns `known` itself when nothing changed, so React can skip the
// update. `items` come from the predictions store; a pick the fan has just locked in has no `cycle` yet, and belongs to
// the match being played now (`cycle`). A different fan (another token) starts again from nothing.
const MAX_PICKS = 200;
const pickKey = (p) => `${p.cycle}-${p.innings}-${p.over}`;

export function mergePicks(known, { token, items }, cycle) {
  const incoming = items.map((p) => (p.cycle === undefined ? { ...p, cycle } : p));
  if (token !== known.token) return { token, picks: incoming };
  const byKey = new Map(known.picks.map((p) => [pickKey(p), p]));
  let changed = false;
  for (const p of incoming) {
    const old = byKey.get(pickKey(p));
    if (old && old.bucket === p.bucket && old.points === p.points) continue;
    byKey.set(pickKey(p), p);
    changed = true;
  }
  if (!changed) return known;
  return { token, picks: [...byKey.values()].slice(-MAX_PICKS) };
}

// The newest finished over the fan had a pick in, for the line on the Predict tab: "Over 4 went for 14. You called 11+:
// +10 points." `items` is the result of feedOf. Chapters come newest first, so the first one with a pick is the latest.
export function latestResult(items) {
  const c = items.find((i) => i.kind === 'chapter' && i.bucket);
  return c ? { number: c.number, runs: c.runs, bucket: c.bucket, points: c.points ?? 0 } : null;
}

export const resultText = ({ number, runs, bucket, points }) =>
  `Over ${number} went for ${runs}. You called ${bucket}: ${points > 0 ? `+${points} points` : 'no points'}.`;
