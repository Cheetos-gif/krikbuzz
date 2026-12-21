// Recomputes an innings scoreboard from scratch from its balls (in seq order).
// The simulator also stores a running snapshot on every ball; a test checks the two always agree.

export const formatOvers = (legalBalls) => `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;

export const runRate = (runs, legalBalls) =>
  legalBalls === 0 ? 0 : Math.round(((runs * 6) / legalBalls) * 100) / 100;

export function computeScorecard(balls) {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let extras = 0;
  const batters = new Map();
  const bowlers = new Map();
  const fallOfWickets = [];

  const batterRow = (name) => {
    if (!batters.has(name)) batters.set(name, { name, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, outKind: null });
    return batters.get(name);
  };
  const bowlerRow = (name) => {
    if (!bowlers.has(name)) bowlers.set(name, { name, legalBalls: 0, runs: 0, wickets: 0 });
    return bowlers.get(name);
  };

  for (const b of balls) {
    runs += b.runs;
    extras += b.extras;
    if (b.legal) legalBalls += 1;

    const bat = batterRow(b.batter);
    batterRow(b.nonStriker);
    bat.runs += b.batRuns;
    if (b.extraType !== 'wide') bat.balls += 1; // a wide is not a ball faced
    if (b.batRuns === 4) bat.fours += 1;
    if (b.batRuns === 6) bat.sixes += 1;

    const bowl = bowlerRow(b.bowler);
    if (b.legal) bowl.legalBalls += 1;
    // Byes and leg-byes are not charged to the bowler; wides and no-balls are.
    bowl.runs += b.batRuns + (b.extraType === 'legbye' ? 0 : b.extras);

    if (b.wicket) {
      wickets += 1;
      const out = batterRow(b.playerOut);
      out.out = true;
      out.outKind = b.wicketKind;
      if (b.wicketKind !== 'run out') bowl.wickets += 1;
      fallOfWickets.push({ wicket: wickets, runs, overs: formatOvers(legalBalls), player: b.playerOut });
    }
  }

  return {
    runs,
    wickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: runRate(runs, legalBalls),
    extras,
    batters: [...batters.values()],
    bowlers: [...bowlers.values()].map((r) => ({ ...r, overs: formatOvers(r.legalBalls) })),
    fallOfWickets,
  };
}
