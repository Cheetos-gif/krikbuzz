import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { initialState, mulberry32, step } from '../src/sim/engine.js';
import { TEAMS } from '../src/sim/teams.js';

const CFG = { overs: 10 };
const A = TEAMS.a.players;

// A fake rng that returns the given numbers in order. The odds table sums to 100, so
// 0.1 = dot, 0.5 = single, 0.75 = four, 0.84 = six, 0.9 = wicket, 0.93 = wide, 0.965 = no-ball, 0.99 = leg-bye.
const rngOf = (...values) => {
  let i = 0;
  return () => values[i++ % values.length];
};
const bowl = (state, ...r) => step(state, rngOf(...r), CFG);

describe('one delivery', () => {
  it('a wide scores 1, is not a legal ball and keeps the strike', () => {
    const { ball, state } = bowl(initialState(), 0.93);
    assert.equal(ball.extraType, 'wide');
    assert.equal(ball.legal, false);
    assert.equal(ball.runs, 1);
    assert.equal(state.legalBalls, 0);
    assert.equal(state.runs, 1);
    assert.equal(state.striker, 0);
  });

  it('a no-ball with a boundary scores 5 off one illegal ball', () => {
    const { ball, state } = bowl(initialState(), 0.978);
    assert.equal(ball.extraType, 'noball');
    assert.equal(ball.batRuns, 4);
    assert.equal(ball.runs, 5);
    assert.equal(state.legalBalls, 0);
  });

  it('a leg-bye is a legal ball, goes to extras not the batter, and swaps the batters', () => {
    const { ball, state } = bowl(initialState(), 0.99);
    assert.equal(ball.extraType, 'legbye');
    assert.equal(ball.legal, true);
    assert.equal(ball.batRuns, 0);
    assert.equal(state.legalBalls, 1);
    assert.equal(state.striker, 1);
  });

  it('a single swaps the batters, a four does not', () => {
    assert.equal(bowl(initialState(), 0.5).state.striker, 1);
    assert.equal(bowl(initialState(), 0.75).state.striker, 0);
  });

  it('a wicket removes the striker and the next batter in takes the strike', () => {
    const { ball, state } = bowl(initialState(), 0.9, 0.1);
    assert.equal(ball.wicket, true);
    assert.equal(ball.wicketKind, 'caught');
    assert.equal(ball.playerOut, A[0]);
    assert.equal(state.wickets, 1);
    assert.equal(A[state.striker], A[2]);
    assert.equal(state.nonStriker, 1);
  });
});

describe('overs', () => {
  it('batters change ends after the sixth legal ball and the over number moves on', () => {
    let state = initialState();
    const balls = [];
    for (let i = 0; i < 7; i++) {
      const r = bowl(state, 0.1);
      balls.push(r.ball);
      state = r.state;
    }
    assert.deepEqual(balls.slice(0, 6).map((b) => b.ballInOver), [1, 2, 3, 4, 5, 6]);
    assert.ok(balls.slice(0, 6).every((b) => b.over === 0));
    assert.equal(balls[6].over, 1);
    assert.equal(balls[6].ballInOver, 1);
    assert.equal(balls[6].batter, A[1]); // swapped at the end of over 0
    assert.notEqual(balls[0].bowler, balls[6].bowler);
  });

  it('a wide inside an over does not count towards its six balls', () => {
    let state = initialState();
    const seen = [];
    for (const r of [0.1, 0.93, 0.1, 0.1, 0.1, 0.1, 0.1]) {
      const out = bowl(state, r);
      seen.push(out.ball);
      state = out.state;
    }
    assert.equal(seen[6].over, 0);
    assert.equal(seen[6].ballInOver, 6);
    assert.equal(seen[6].legalBalls, 6);
  });
});

describe('innings and match ending', () => {
  it('the first innings ends when all overs are bowled and sets the target', () => {
    let state = initialState();
    let last;
    for (let i = 0; i < 12; i++) {
      last = step(state, rngOf(0.84), { overs: 2 }); // sixes
      state = last.state;
    }
    assert.equal(last.ball.inningsEnd, true);
    assert.equal(last.ball.matchEnd, false);
    assert.equal(last.ball.scoreRuns, 72);
    assert.equal(state.innings, 2);
    assert.equal(state.target, 73);
    assert.equal(state.battingTeam, 'b');
    assert.equal(state.legalBalls, 0);
  });

  it('the first innings ends on the tenth wicket', () => {
    let state = initialState();
    let last;
    for (let i = 0; i < 10; i++) {
      last = bowl(state, 0.9, 0.1);
      state = last.state;
    }
    assert.equal(last.ball.scoreWickets, 10);
    assert.equal(last.ball.inningsEnd, true);
    assert.equal(state.innings, 2);
  });

  it('the chase ends the moment the target is reached, and a new cycle starts', () => {
    const chase = initialState({ innings: 2, battingTeam: 'b', target: 5 });
    const first = bowl(chase, 0.75); // 4 runs, not there yet
    assert.equal(first.ball.inningsEnd, false);
    const second = bowl(first.state, 0.5); // 1 run: 5 = target
    assert.equal(second.ball.inningsEnd, true);
    assert.equal(second.ball.matchEnd, true);
    assert.equal(second.state.cycle, 2);
    assert.equal(second.state.innings, 1);
    assert.equal(second.state.battingTeam, 'b'); // teams swap who bats first each cycle
    assert.equal(second.state.runs, 0);
  });

  it('the chase ends when the overs run out even if the target is not reached', () => {
    let state = initialState({ innings: 2, battingTeam: 'b', target: 100 });
    let last;
    for (let i = 0; i < 6; i++) {
      last = step(state, rngOf(0.1), { overs: 1 });
      state = last.state;
    }
    assert.equal(last.ball.matchEnd, true);
  });
});

describe('whole simulated matches', () => {
  function playCycles(seed, cycles) {
    const rng = mulberry32(seed);
    let state = initialState();
    const balls = [];
    while (state.cycle <= cycles) {
      const r = step(state, rng, CFG);
      balls.push(r.ball);
      state = r.state;
    }
    return balls;
  }

  it('is repeatable for the same seed', () => {
    assert.deepEqual(playCycles(7, 1), playCycles(7, 1));
  });

  it('obeys the rules of cricket across many seeds', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const balls = playCycles(seed, 2);
      let prev = null;
      for (const b of balls) {
        assert.ok(b.legalBalls <= CFG.overs * 6, `seed ${seed}: too many legal balls`);
        assert.ok(b.scoreWickets <= 10);
        assert.ok(b.over < CFG.overs);
        assert.ok(b.ballInOver >= 0 && b.ballInOver <= 6);
        assert.equal(b.runs, b.batRuns + b.extras);
        if (prev && prev.cycle === b.cycle && prev.innings === b.innings) {
          assert.equal(b.scoreRuns, prev.scoreRuns + b.runs, `seed ${seed}: score is not cumulative`);
          assert.ok(!prev.inningsEnd, 'balls after the innings ended');
        }
        if (b.innings === 2 && b.inningsEnd) {
          const reachedTarget = b.scoreRuns >= b.target;
          const allOut = b.scoreWickets === 10;
          const overs = b.legalBalls === CFG.overs * 6;
          assert.ok(reachedTarget || allOut || overs);
        }
        prev = b;
      }
    }
  });
});
