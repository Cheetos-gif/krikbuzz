import { describe, expect, it } from 'vitest';
import { computeCard, creaseOf, endsAfter, hasWholeInnings, inningsOf, scorecardOf } from '../lib/crease.js';

// Build an innings ball by ball, keeping the running score the way the server does.
function innings({ cycle = 1, inn = 1, batters = ['A Bat', 'B Bat'], bowlers = ['X Bowl', 'Y Bowl'], overs = 10 } = {}) {
  let runs = 0;
  let wickets = 0;
  let legalBalls = 0;
  let striker = batters[0];
  let non = batters[1];
  let next = 2;
  let seq = 0;
  const out = [];
  const bowl = (spec = {}) => {
    const o = { batRuns: 0, extras: 0, extraType: null, wicket: false, wicketKind: null, playerOut: null, ...spec };
    if (o.wicket && !o.playerOut) o.playerOut = striker;
    const legal = o.extraType !== 'wide' && o.extraType !== 'noball';
    const over = Math.floor(legalBalls / 6);
    const ball = {
      seq: ++seq, cycle, innings: inn, battingTeam: 'a', over, ballInOver: (legalBalls % 6) + 1, legal,
      batter: striker, nonStriker: non, bowler: bowlers[over % bowlers.length],
      batRuns: o.batRuns, extras: o.extras, extraType: o.extraType, runs: o.batRuns + o.extras,
      wicket: o.wicket, wicketKind: o.wicketKind, playerOut: o.playerOut, target: null, inningsEnd: false, matchEnd: false,
    };
    runs += ball.runs;
    if (ball.wicket) wickets += 1;
    if (legal) legalBalls += 1;
    ball.scoreRuns = runs;
    ball.scoreWickets = wickets;
    ball.legalBalls = legalBalls;
    out.push(ball);
    // The simulator's own bookkeeping, mirrored: odd runs swap, a wicket brings in the next batter, an over swaps.
    const ran = o.extraType === 'legbye' ? o.extras : o.extraType === 'wide' ? 0 : o.batRuns;
    if (ran % 2 === 1) [striker, non] = [non, striker];
    if (o.wicket) {
      const fresh = batters[next++] ?? `Late ${next}`;
      if (striker === o.playerOut) striker = fresh;
      else non = fresh;
    }
    if (legal && legalBalls % 6 === 0) [striker, non] = [non, striker];
    return ball;
  };
  return { balls: out, bowl };
}

const match = (extra = {}) => ({ cycle: 1, innings: 1, overs: 10, scoreboard: null, ...extra });

describe('endsAfter: who stands where after the newest ball', () => {
  const ball = (o) => ({ batter: 'A', nonStriker: 'B', batRuns: 0, extras: 0, extraType: null, legal: true, legalBalls: 3, wicket: false, playerOut: null, ...o });

  it('a dot or an even number of runs leaves the same batter on strike', () => {
    expect(endsAfter(ball())).toEqual({ striker: 'A', nonStriker: 'B' });
    expect(endsAfter(ball({ batRuns: 2 }))).toEqual({ striker: 'A', nonStriker: 'B' });
    expect(endsAfter(ball({ batRuns: 4 }))).toEqual({ striker: 'A', nonStriker: 'B' });
  });
  it('an odd number of runs swaps ends', () => {
    expect(endsAfter(ball({ batRuns: 1 }))).toEqual({ striker: 'B', nonStriker: 'A' });
    expect(endsAfter(ball({ batRuns: 3 }))).toEqual({ striker: 'B', nonStriker: 'A' });
  });
  it('the end of an over swaps them again', () => {
    expect(endsAfter(ball({ legalBalls: 6 }))).toEqual({ striker: 'B', nonStriker: 'A' });
    expect(endsAfter(ball({ legalBalls: 12, batRuns: 1 }))).toEqual({ striker: 'A', nonStriker: 'B' }); // single, then the over ends
  });
  it('a wide does not swap, and a wide is not the end of an over even at 6 legal balls', () => {
    expect(endsAfter(ball({ extraType: 'wide', extras: 1, legal: false, legalBalls: 6 }))).toEqual({ striker: 'A', nonStriker: 'B' });
  });
  it('a no-ball counts the runs off the bat', () => {
    expect(endsAfter(ball({ extraType: 'noball', extras: 1, batRuns: 1, legal: false }))).toEqual({ striker: 'B', nonStriker: 'A' });
    expect(endsAfter(ball({ extraType: 'noball', extras: 1, batRuns: 0, legal: false }))).toEqual({ striker: 'A', nonStriker: 'B' });
  });
  it('leg byes swap by the number of leg byes, not the bat', () => {
    expect(endsAfter(ball({ extraType: 'legbye', extras: 1 }))).toEqual({ striker: 'B', nonStriker: 'A' });
    expect(endsAfter(ball({ extraType: 'legbye', extras: 2 }))).toEqual({ striker: 'A', nonStriker: 'B' });
  });
  it('a wicket puts an unknown new batter at the end of the one who got out', () => {
    expect(endsAfter(ball({ wicket: true, playerOut: 'A' }))).toEqual({ striker: 'New batter', nonStriker: 'B' });
    expect(endsAfter(ball({ wicket: true, playerOut: 'B' }))).toEqual({ striker: 'A', nonStriker: 'New batter' }); // a run out at the other end
  });
  it('a wicket on the last ball of an over: the new batter ends up at the non-striker end', () => {
    expect(endsAfter(ball({ wicket: true, playerOut: 'A', legalBalls: 6 }))).toEqual({ striker: 'B', nonStriker: 'New batter' });
  });
});

describe('creaseOf: the strip under the score card', () => {
  it('matches a hand count over several balls, with a wide, a dot, a four and a wicket', () => {
    const inn = innings();
    inn.bowl({ batRuns: 1 }); // A 1(1), strike to B
    inn.bowl({ batRuns: 4 }); // B 4(1)
    inn.bowl({ extraType: 'wide', extras: 1 }); // wide: not a ball faced, 1 to X
    inn.bowl({ batRuns: 0 }); // B dot
    const c = creaseOf(inn.balls, match());
    expect(c.figures).toBe('live');
    const byName = Object.fromEntries(c.batters.map((b) => [b.name, b]));
    expect(byName['A Bat']).toMatchObject({ runs: 1, balls: 1, onStrike: false });
    expect(byName['B Bat']).toMatchObject({ runs: 4, balls: 2, onStrike: true }); // faced the four and the dot, not the wide
    expect(c.bowler).toMatchObject({ name: 'X Bowl', runs: 6, wickets: 0, overs: '0.3', overDone: false }); // 1 + 4 + 1 wide + 0: three legal balls
    expect(c.batters.map((b) => b.name)).toEqual(['A Bat', 'B Bat']); // batting order, not strike order
  });

  it('a leg bye is not charged to the bowler, and a no-ball is', () => {
    const inn = innings();
    inn.bowl({ extraType: 'legbye', extras: 1 });
    inn.bowl({ extraType: 'noball', extras: 1, batRuns: 2 });
    const c = creaseOf(inn.balls, match());
    expect(c.bowler.runs).toBe(3); // 0 for the leg bye, 1 + 2 for the no-ball
    expect(c.bowler.overs).toBe('0.1');
  });

  it('a wicket: a caught batter is the bowler\'s wicket, a run out is not, and the new batter shows as New batter', () => {
    const inn = innings();
    inn.bowl({ batRuns: 2 });
    inn.bowl({ wicket: true, wicketKind: 'caught', playerOut: 'A Bat' });
    let c = creaseOf(inn.balls, match());
    expect(c.bowler.wickets).toBe(1);
    expect(c.batters.map((b) => [b.name, b.onStrike, b.isNew])).toEqual([['B Bat', false, false], ['New batter', true, true]]);
    expect(c.batters[1]).toMatchObject({ runs: null, balls: null });
    inn.bowl({ wicket: true, wicketKind: 'run out', playerOut: 'B Bat' }); // the new batter (C) has now faced... the ball names C
    c = creaseOf(inn.balls, match());
    expect(c.bowler.wickets).toBe(1); // still 1: a run out is not the bowler's
  });

  it('after the sixth legal ball the over is done and the strike has changed', () => {
    const inn = innings();
    for (let i = 0; i < 6; i++) inn.bowl({ batRuns: 0 });
    const c = creaseOf(inn.balls, match());
    expect(c.bowler).toMatchObject({ name: 'X Bowl', overs: '1.0', overDone: true });
    expect(c.batters.find((b) => b.onStrike).name).toBe('B Bat');
  });

  it('the next ball names the new bowler, and the strike follows', () => {
    const inn = innings();
    for (let i = 0; i < 6; i++) inn.bowl({ batRuns: 0 });
    inn.bowl({ batRuns: 1 });
    const c = creaseOf(inn.balls, match());
    expect(c.bowler).toMatchObject({ name: 'Y Bowl', overs: '0.1', runs: 1, overDone: false });
    expect(c.batters.find((b) => b.onStrike).name).toBe('A Bat'); // B faced it, took a single, so A is back on strike
  });

  it('100 or more runs and ten wickets do not break anything', () => {
    const inn = innings({ batters: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'] });
    for (let i = 0; i < 30; i++) inn.bowl({ batRuns: 4 });
    for (let w = 0; w < 9; w++) inn.bowl({ wicket: true, wicketKind: 'bowled' });
    const c = creaseOf(inn.balls, match());
    const last = inn.balls.at(-1);
    expect(last.scoreRuns).toBe(120);
    expect(c.batters).toHaveLength(2);
    expect(Number.isFinite(c.bowler.runs)).toBe(true);
  });

  it('an innings that has just ended keeps the figures but has nobody on strike', () => {
    const inn = innings();
    inn.bowl({ batRuns: 2 });
    inn.balls.at(-1).inningsEnd = true;
    const c = creaseOf(inn.balls, match());
    expect(c.ended).toBe(true);
    expect(c.batters.some((b) => b.onStrike)).toBe(false);
  });

  it('the new innings starts from nothing, even though the old innings balls are still kept', () => {
    const first = innings({ inn: 1 });
    for (let i = 0; i < 8; i++) first.bowl({ batRuns: 6 });
    const second = innings({ inn: 2, batters: ['P', 'Q'], bowlers: ['R', 'S'] });
    second.bowl({ batRuns: 1 });
    const all = [...first.balls, ...second.balls];
    const c = creaseOf(all, match({ innings: 2 }));
    expect(c.batters.map((b) => [b.name, b.runs])).toEqual([['P', 1], ['Q', 0]]);
    expect(c.bowler).toMatchObject({ name: 'R', runs: 1 });
  });

  it('two matches in one list: only the newest match\'s innings counts', () => {
    const old = innings({ cycle: 1, inn: 2, batters: ['A Bat', 'B Bat'] });
    old.bowl({ batRuns: 6 });
    const now = innings({ cycle: 2, inn: 1, batters: ['A Bat', 'B Bat'] });
    now.bowl({ batRuns: 1 });
    const c = creaseOf([...old.balls, ...now.balls], match({ cycle: 2 }));
    expect(c.batters.find((b) => b.name === 'A Bat').runs).toBe(1); // not 7
  });

  it('when the start of the innings is missing, it uses the server figures instead of wrong ones', () => {
    const inn = innings();
    for (let i = 0; i < 20; i++) inn.bowl({ batRuns: 1 });
    const partial = inn.balls.slice(10); // the first ten balls are not on the phone
    const scoreboard = {
      batters: [{ name: 'A Bat', runs: 11, balls: 11, fours: 0, sixes: 0, out: false }, { name: 'B Bat', runs: 9, balls: 9, fours: 0, sixes: 0, out: false }],
      bowlers: [{ name: 'X Bowl', legalBalls: 6, runs: 6, wickets: 0, overs: '1.0' }, { name: 'Y Bowl', legalBalls: 6, runs: 6, wickets: 0, overs: '1.0' }],
    };
    const c = creaseOf(partial, match({ scoreboard }));
    expect(c.figures).toBe('scoreboard');
    expect(c.batters.map((b) => [b.name, b.runs])).toEqual([['A Bat', 11], ['B Bat', 9]]);
  });

  it('with no start of the innings and no usable server figures, it shows no numbers rather than wrong ones', () => {
    const inn = innings();
    for (let i = 0; i < 20; i++) inn.bowl({ batRuns: 1 });
    const c = creaseOf(inn.balls.slice(10), match({ scoreboard: null }));
    expect(c.batters.every((b) => b.runs === null && b.balls === null)).toBe(true);
    expect(c.bowler.runs).toBeNull();
    const stale = creaseOf(inn.balls.slice(10), match({ innings: 2, scoreboard: { batters: [{ name: 'A Bat', runs: 99, balls: 9 }], bowlers: [] } }));
    expect(stale.batters.every((b) => b.runs === null)).toBe(true); // those server figures are for a different innings
  });

  it('is null with no balls', () => {
    expect(creaseOf([], match())).toBeNull();
  });
});

describe('hasWholeInnings and inningsOf', () => {
  it('knows the first ball of an innings from its own snapshot', () => {
    const inn = innings();
    inn.bowl({ batRuns: 4 });
    inn.bowl({ batRuns: 0 });
    expect(hasWholeInnings(inn.balls)).toBe(true);
    expect(hasWholeInnings(inn.balls.slice(1))).toBe(false);
    expect(hasWholeInnings([])).toBe(false);
  });
  it('a wide as the very first delivery still counts as the first ball', () => {
    const inn = innings();
    inn.bowl({ extraType: 'wide', extras: 1 });
    inn.bowl({ batRuns: 1 });
    expect(hasWholeInnings(inn.balls)).toBe(true);
  });
  it('a wicket as the very first ball still counts', () => {
    const inn = innings();
    inn.bowl({ wicket: true, wicketKind: 'bowled', playerOut: 'A Bat' });
    expect(hasWholeInnings(inn.balls)).toBe(true);
  });
  it('inningsOf drops the balls of other innings and matches', () => {
    const a = innings({ cycle: 1, inn: 1 });
    a.bowl();
    const b = innings({ cycle: 1, inn: 2 });
    b.bowl();
    b.bowl();
    expect(inningsOf([...a.balls, ...b.balls])).toHaveLength(2);
    expect(inningsOf([])).toEqual([]);
  });
});

describe('scorecardOf and computeCard', () => {
  it('computes batters and bowlers like the server', () => {
    const inn = innings();
    inn.bowl({ batRuns: 4 });
    inn.bowl({ batRuns: 6 });
    inn.bowl({ wicket: true, wicketKind: 'caught', playerOut: 'A Bat' });
    const card = computeCard(inn.balls);
    expect(card.batters.find((b) => b.name === 'A Bat')).toMatchObject({ runs: 10, balls: 3, fours: 1, sixes: 1, out: true, outKind: 'caught' });
    expect(card.bowlers[0]).toMatchObject({ name: 'X Bowl', runs: 10, wickets: 1, legalBalls: 3, overs: '0.3' });
  });
  it('is the live figures when the whole innings is there, the server figures when it is not, and null otherwise', () => {
    const inn = innings();
    for (let i = 0; i < 12; i++) inn.bowl({ batRuns: 1 });
    expect(scorecardOf(inn.balls, match()).source).toBe('live');
    const sb = { batters: [{ name: 'A Bat', runs: 1, balls: 1, fours: 0, sixes: 0, out: false }], bowlers: [] };
    expect(scorecardOf(inn.balls.slice(5), match({ scoreboard: sb }))).toMatchObject({ source: 'scoreboard', batters: sb.batters });
    expect(scorecardOf(inn.balls.slice(5), match({ scoreboard: null }))).toBeNull();
    expect(scorecardOf([], match())).toBeNull();
  });
});
