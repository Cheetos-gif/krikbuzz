// The fact sheet: everything "Ask the match" is allowed to know, computed from Postgres by OUR code.
// The AI only phrases an answer from this; the direct answers read from it too, so both always agree.
import { computeScorecard, formatOvers } from '../scorecard.js';
import { TEAMS } from '../sim/teams.js';
import { rowToBall } from '../store.js';

const round2 = (n) => Math.round(n * 100) / 100;
const otherTeam = (t) => (t === 'a' ? 'b' : 'a');

function inningsFacts(inningsNo, balls, { battingTeam, state, oversPerSide }) {
  const card = computeScorecard(balls);
  const last = balls.at(-1);
  const completed = Boolean(last?.inningsEnd);

  const batters = card.batters
    .filter((b) => b.balls > 0 || b.out)
    .map((b) => ({
      name: b.name, runs: b.runs, balls: b.balls, fours: b.fours, sixes: b.sixes,
      strikeRate: b.balls ? round2((b.runs * 100) / b.balls) : 0,
      out: b.out, howOut: b.outKind,
    }));
  const bowlers = card.bowlers.map((b) => ({
    name: b.name, overs: b.overs, runsConceded: b.runs, wickets: b.wickets,
    economy: b.legalBalls ? round2((b.runs * 6) / b.legalBalls) : 0,
  }));

  const overRuns = new Map();
  for (const b of balls) overRuns.set(b.over, (overRuns.get(b.over) ?? 0) + b.runs);
  const [bigOver, bigRuns] = [...overRuns.entries()].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0] ?? [];

  const topScorer = [...batters].sort((x, y) => y.runs - x.runs || x.balls - y.balls)[0] ?? null;
  const bestBowler = [...bowlers].sort((x, y) => y.wickets - x.wickets || x.runsConceded - y.runsConceded)[0] ?? null;

  return {
    innings: inningsNo,
    battingTeam: TEAMS[battingTeam].name,
    bowlingTeam: TEAMS[otherTeam(battingTeam)].name,
    status: completed || inningsNo < state.innings ? 'completed' : 'in progress',
    runs: card.runs,
    wickets: card.wickets,
    overs: card.overs,
    legalBalls: card.legalBalls,
    oversPerSide,
    runRate: card.runRate,
    extras: card.extras,
    fours: batters.reduce((n, b) => n + b.fours, 0),
    sixes: batters.reduce((n, b) => n + b.sixes, 0),
    topScorer: topScorer && { name: topScorer.name, runs: topScorer.runs, balls: topScorer.balls },
    bestBowler: bestBowler && { name: bestBowler.name, wickets: bestBowler.wickets, runsConceded: bestBowler.runsConceded, overs: bestBowler.overs },
    biggestOver: bigRuns === undefined ? null : { overNumber: bigOver + 1, runs: bigRuns },
    batters,
    bowlers,
    fallOfWickets: card.fallOfWickets.map((f) => ({ wicket: f.wicket, score: f.runs, overs: f.overs, batter: f.player })),
  };
}

// The match being played right now (the current cycle of the demo loop).
export async function buildFacts(pool, matchId) {
  const { rows } = await pool.query('SELECT * FROM matches WHERE id = $1', [matchId]);
  const m = rows[0];
  if (!m) return null;
  const state = m.sim_state ?? { cycle: m.cycle, innings: 1, battingTeam: 'a', target: null };
  const { rows: ballRows } = await pool.query('SELECT * FROM balls WHERE match_id = $1 AND cycle = $2 ORDER BY seq', [matchId, state.cycle]);
  const balls = ballRows.map(rowToBall);

  const innings = [];
  for (const no of [1, 2]) {
    const list = balls.filter((b) => b.innings === no);
    if (list.length === 0) continue;
    innings.push(inningsFacts(no, list, { battingTeam: list[0].battingTeam, state, oversPerSide: m.overs }));
  }

  const allBatters = innings.flatMap((i) => i.batters.map((b) => ({ ...b, team: i.battingTeam })));
  const allBowlers = innings.flatMap((i) => i.bowlers.map((b) => ({ ...b, team: i.bowlingTeam })));
  const topScorer = [...allBatters].sort((x, y) => y.runs - x.runs || x.balls - y.balls)[0];
  const bestBowler = [...allBowlers].sort((x, y) => y.wickets - x.wickets || x.runsConceded - y.runsConceded)[0];

  const current = innings.find((i) => i.status === 'in progress') ?? null;
  const last = balls.at(-1) ?? null;
  const first = innings.find((i) => i.innings === 1);

  let chase = null;
  if (state.innings === 2 && state.target !== null && current) {
    const ballsLeft = m.overs * 6 - current.legalBalls;
    const runsNeeded = Math.max(0, state.target - current.runs);
    chase = {
      battingTeam: current.battingTeam,
      target: state.target,
      runsNeeded,
      ballsLeft,
      requiredRate: ballsLeft > 0 ? round2((runsNeeded * 6) / ballsLeft) : null,
      firstInningsScore: first ? `${first.runs}/${first.wickets}` : null,
    };
  }

  const facts = {
    match: {
      teamA: m.team_a,
      teamB: m.team_b,
      oversPerSide: m.overs,
      ballsBowledSoFar: balls.length,
      status: balls.length === 0 ? 'not started' : 'in progress',
      currentInnings: current?.innings ?? null,
      battingNow: current?.battingTeam ?? null,
    },
    innings,
    topScorerOfMatch: topScorer ? { name: topScorer.name, team: topScorer.team, runs: topScorer.runs, balls: topScorer.balls } : null,
    bestBowlerOfMatch: bestBowler ? { name: bestBowler.name, team: bestBowler.team, wickets: bestBowler.wickets, runsConceded: bestBowler.runsConceded, overs: bestBowler.overs } : null,
    totals: {
      fours: innings.reduce((n, i) => n + i.fours, 0),
      sixes: innings.reduce((n, i) => n + i.sixes, 0),
    },
    chase,
    lastBall: last && {
      over: formatOvers(last.legalBalls),
      batter: last.batter,
      bowler: last.bowler,
      runsOffTheBat: last.batRuns,
      extras: last.extras,
      extraType: last.extraType,
      totalRuns: last.runs,
      wicket: last.wicket,
      wicketKind: last.wicketKind,
      batterOut: last.playerOut,
      scoreAfter: `${last.scoreRuns}/${last.scoreWickets}`,
      battingTeam: TEAMS[last.battingTeam].name,
    },
    roster: { [TEAMS.a.name]: TEAMS.a.players, [TEAMS.b.name]: TEAMS.b.players },
  };
  return { facts, seq: m.last_seq };
}
