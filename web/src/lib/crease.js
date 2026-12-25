// Who is batting and bowling, and their figures, worked out from the balls on the phone.
//
// `match.scoreboard` (from the server) only refreshes at the end of an over or on a wicket, so it is stale for most
// of an over. The balls already carry everything needed, so the figures are recomputed here on every ball, with the
// SAME rules as server/src/scorecard.js:
//   - a wide is not a ball faced
//   - byes and leg byes are not charged to the bowler; wides and no-balls are
//   - a run out is not the bowler's wicket
//
// The phone keeps only the newest balls (80 live, 30 in the offline copy). A whole innings is about 65 to 72 balls,
// so normally everything is there. If the start of the innings is missing, the sums would be too small, and a wrong
// number is worse than a stale one, so we fall back to the server's scoreboard figures then.
import { oversLabel } from './format.js';

// The balls of the innings the newest ball belongs to. (The kept balls can span two matches.)
export const inningsOf = (balls) => {
  const last = balls.at(-1);
  return last ? balls.filter((b) => b.cycle === last.cycle && b.innings === last.innings) : [];
};

// Is the first ball of the innings among them? Its own snapshot says so: after the very first ball the running score
// is just that ball's runs, with nothing before it.
export const hasWholeInnings = (list) => {
  const first = list[0];
  return Boolean(first) && first.scoreRuns === first.runs && first.scoreWickets === (first.wicket ? 1 : 0) && first.legalBalls === (first.legal ? 1 : 0);
};

// The scorecard of a list of balls (oldest first). Same rules as the server.
export function computeCard(list) {
  const batters = new Map();
  const bowlers = new Map();
  const batterRow = (name) => {
    if (!batters.has(name)) batters.set(name, { name, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, outKind: null });
    return batters.get(name);
  };
  const bowlerRow = (name) => {
    if (!bowlers.has(name)) bowlers.set(name, { name, legalBalls: 0, runs: 0, wickets: 0 });
    return bowlers.get(name);
  };
  for (const b of list) {
    const bat = batterRow(b.batter);
    batterRow(b.nonStriker);
    bat.runs += b.batRuns;
    if (b.extraType !== 'wide') bat.balls += 1;
    if (b.batRuns === 4) bat.fours += 1;
    if (b.batRuns === 6) bat.sixes += 1;
    const bowl = bowlerRow(b.bowler);
    if (b.legal) bowl.legalBalls += 1;
    bowl.runs += b.batRuns + (b.extraType === 'legbye' ? 0 : b.extras);
    if (b.wicket) {
      const out = batterRow(b.playerOut);
      out.out = true;
      out.outKind = b.wicketKind;
      if (b.wicketKind !== 'run out') bowl.wickets += 1;
    }
  }
  return {
    batters: [...batters.values()],
    bowlers: [...bowlers.values()].map((r) => ({ ...r, overs: oversLabel(r.legalBalls) })),
  };
}

// The full scorecard to show: worked out live when the whole innings is on the phone, otherwise the server's
// figures (if they are for this same innings), otherwise nothing.
export function scorecardOf(balls, match) {
  const list = inningsOf(balls);
  const last = list.at(-1);
  if (!last) return null;
  if (hasWholeInnings(list)) return { source: 'live', ...computeCard(list) };
  const sb = match?.scoreboard;
  if (sb?.batters?.length && match.cycle === last.cycle && match.innings === last.innings) {
    return { source: 'scoreboard', batters: sb.batters, bowlers: sb.bowlers };
  }
  return null;
}

export const NEW_BATTER = 'New batter';

// Where the batters stand AFTER the newest ball. A ball names the batters as they were BEFORE it was bowled, so:
//   1. they swap ends if the runs they ran are odd (runs off the bat; for a leg bye the leg byes; a wide runs nothing)
//   2. a batter who got out is replaced by an unknown new batter, who takes that end
//   3. they swap again after the sixth legal ball of an over
// Returns { striker, nonStriker } as names. The new batter's name is unknown until the next ball.
export function endsAfter(ball) {
  let striker = ball.batter;
  let non = ball.nonStriker;
  const ran = ball.extraType === 'legbye' ? ball.extras : ball.extraType === 'wide' ? 0 : ball.batRuns;
  if (ran % 2 === 1) [striker, non] = [non, striker];
  if (ball.wicket) {
    if (striker === ball.playerOut) striker = NEW_BATTER;
    else if (non === ball.playerOut) non = NEW_BATTER;
  }
  if (ball.legal && ball.legalBalls % 6 === 0) [striker, non] = [non, striker];
  return { striker, nonStriker: non };
}

// The two batters and the bowler for the strip under the score card, from the balls and the match.
//   batters: [{ name, runs, balls, onStrike, isNew }]  (runs/balls are null when they cannot be known)
//   bowler:  { name, runs, wickets, overs, overDone } or null
//   figures: 'live' (worked out from the balls) or 'scoreboard' (the server's, possibly a few balls old)
export function creaseOf(balls, match) {
  const list = inningsOf(balls);
  const last = list.at(-1);
  if (!last) return null;

  const whole = hasWholeInnings(list);
  const card = whole ? computeCard(list) : null;
  const sb = !whole && match?.cycle === last.cycle && match?.innings === last.innings ? match.scoreboard : null;
  const batterFigures = (name) => (card ?? sb)?.batters?.find((r) => r.name === name) ?? null;
  const bowlerFigures = (name) => (card ?? sb)?.bowlers?.find((r) => r.name === name) ?? null;

  const ends = endsAfter(last);
  const ended = last.inningsEnd;
  const rows = [ends.striker, ends.nonStriker].map((name) => {
    if (name === NEW_BATTER) return { name, runs: null, balls: null, onStrike: !ended && ends.striker === NEW_BATTER, isNew: true };
    const f = batterFigures(name);
    return { name, runs: f ? f.runs : null, balls: f ? f.balls : null, onStrike: !ended && name === ends.striker, isNew: false };
  });
  // Keep a steady order in the strip (the batter who came in first stays on top), so the rows do not swap places
  // every time the strike changes. A new batter goes last.
  const order = card ? card.batters.map((r) => r.name) : [last.batter, last.nonStriker];
  const rank = (r) => (r.isNew ? Infinity : order.indexOf(r.name) === -1 ? order.length : order.indexOf(r.name));
  rows.sort((a, b) => rank(a) - rank(b));

  const bf = bowlerFigures(last.bowler);
  const legalBalls = bf ? bf.legalBalls : null;
  return {
    figures: whole ? 'live' : 'scoreboard',
    ended,
    batters: rows,
    bowler: {
      name: last.bowler,
      runs: bf ? bf.runs : null,
      wickets: bf ? bf.wickets : null,
      overs: legalBalls === null ? null : oversLabel(legalBalls),
      overDone: last.legal && last.legalBalls % 6 === 0,
    },
  };
}
