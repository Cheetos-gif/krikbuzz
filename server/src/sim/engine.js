// Pure ball-by-ball engine: no database, no timers. step(state, rng, cfg) bowls one ball and
// returns { ball, state }. Pass a seeded rng (mulberry32) and the match repeats exactly.
import { BOWLER_SLOTS, TEAMS } from './teams.js';

export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// w = relative odds. legal=false means the ball does not count towards the over.
const OUTCOMES = [
  { w: 34, bat: 0, extras: 0, legal: true }, // dot
  { w: 28, bat: 1, extras: 0, legal: true },
  { w: 7, bat: 2, extras: 0, legal: true },
  { w: 1, bat: 3, extras: 0, legal: true },
  { w: 11, bat: 4, extras: 0, legal: true },
  { w: 6, bat: 6, extras: 0, legal: true },
  { w: 5, bat: 0, extras: 0, legal: true, wicket: true },
  { w: 4, bat: 0, extras: 1, extraType: 'wide', legal: false },
  { w: 1.2, bat: 0, extras: 1, extraType: 'noball', legal: false },
  { w: 0.5, bat: 1, extras: 1, extraType: 'noball', legal: false },
  { w: 0.3, bat: 4, extras: 1, extraType: 'noball', legal: false },
  { w: 2, bat: 0, extras: 1, extraType: 'legbye', legal: true },
];

const WICKET_KINDS = [
  ['caught', 45],
  ['bowled', 30],
  ['lbw', 15],
  ['run out', 10],
];

function pickWeighted(rng, items, weightOf) {
  let r = rng() * items.reduce((n, i) => n + weightOf(i), 0);
  for (const item of items) {
    r -= weightOf(item);
    if (r < 0) return item;
  }
  return items[items.length - 1];
}

const other = (team) => (team === 'a' ? 'b' : 'a');

export function initialState({ cycle = 1, innings = 1, battingTeam, target = null } = {}) {
  return {
    cycle,
    innings,
    // Team A bats first in odd cycles, team B in even cycles.
    battingTeam: battingTeam ?? (cycle % 2 === 1 ? 'a' : 'b'),
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    target,
    striker: 0,
    nonStriker: 1,
    nextBatter: 2,
  };
}

export function step(state, rng, { overs }) {
  const s = state;
  const batters = TEAMS[s.battingTeam].players;
  const bowlers = TEAMS[other(s.battingTeam)].players;
  const overNo = Math.floor(s.legalBalls / 6);
  const bowler = bowlers[BOWLER_SLOTS[overNo % BOWLER_SLOTS.length]];

  const o = pickWeighted(rng, OUTCOMES, (x) => x.w);
  const total = o.bat + o.extras;
  const runs = s.runs + total;
  const wickets = s.wickets + (o.wicket ? 1 : 0);
  const legalBalls = s.legalBalls + (o.legal ? 1 : 0);

  let { striker, nonStriker, nextBatter } = s;
  const batter = batters[striker];
  const nonStrikerName = batters[nonStriker];

  // Batters cross on an odd number of runs they ran: bat runs, or leg-byes. Never on wides.
  const ran = o.extraType === 'legbye' ? o.extras : o.bat;
  if (ran % 2 === 1) [striker, nonStriker] = [nonStriker, striker];

  let wicketKind = null;
  let playerOut = null;
  if (o.wicket) {
    wicketKind = pickWeighted(rng, WICKET_KINDS, (k) => k[1])[0];
    playerOut = batter;
    // The new batter takes the dismissed batter's end. (The tenth wicket ends the innings.)
    if (wickets < 10) striker = nextBatter++;
  }

  // End of over: the batters change ends.
  if (o.legal && legalBalls % 6 === 0) [striker, nonStriker] = [nonStriker, striker];

  const inningsEnd =
    wickets >= 10 || legalBalls >= overs * 6 || (s.target !== null && runs >= s.target);
  const matchEnd = inningsEnd && s.innings === 2;

  const ball = {
    cycle: s.cycle,
    innings: s.innings,
    battingTeam: s.battingTeam,
    over: overNo,
    ballInOver: o.legal ? legalBalls % 6 || 6 : legalBalls % 6,
    legal: o.legal,
    batter,
    nonStriker: nonStrikerName,
    bowler,
    batRuns: o.bat,
    extras: o.extras,
    extraType: o.extraType ?? null,
    runs: total,
    wicket: Boolean(o.wicket),
    wicketKind,
    playerOut,
    scoreRuns: runs,
    scoreWickets: wickets,
    legalBalls,
    target: s.target,
    inningsEnd,
    matchEnd,
  };

  let next;
  if (!inningsEnd) {
    next = { ...s, runs, wickets, legalBalls, striker, nonStriker, nextBatter };
  } else if (s.innings === 1) {
    next = initialState({ cycle: s.cycle, innings: 2, battingTeam: other(s.battingTeam), target: runs + 1 });
  } else {
    next = initialState({ cycle: s.cycle + 1 });
  }
  return { ball, state: next };
}
