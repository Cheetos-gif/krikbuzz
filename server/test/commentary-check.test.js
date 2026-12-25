import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { initialState, mulberry32, step } from '../src/sim/engine.js';
import { checkLine } from '../src/services/commentaryCheck.js';
import { templateLine } from '../src/services/commentary.js';

// Mumbai Mavericks (team "a") are batting. Aarav Sharma is on strike, Rohan Iyer is at the other end, and Harsh
// Balaji of Chennai Chargers is bowling. Every test changes only what it is about.
const ball = (o = {}) => ({
  seq: 41, matchId: 'demo', cycle: 1, innings: 1, battingTeam: 'a', over: 3, ballInOver: 2, legal: true,
  batter: 'Aarav Sharma', nonStriker: 'Rohan Iyer', bowler: 'Harsh Balaji',
  batRuns: 0, extras: 0, extraType: null, runs: 0, wicket: false, wicketKind: null, playerOut: null,
  scoreRuns: 24, scoreWickets: 1, legalBalls: 20, target: null, inningsEnd: false, matchEnd: false, ...o,
});
const four = ball({ batRuns: 4, runs: 4, scoreRuns: 28 });
const six = ball({ batRuns: 6, runs: 6, scoreRuns: 30 });
const single = ball({ batRuns: 1, runs: 1, scoreRuns: 25 });
const dot = ball();
const wide = ball({ extraType: 'wide', extras: 1, runs: 1, legal: false, scoreRuns: 25 });
const caught = ball({ wicket: true, wicketKind: 'caught', playerOut: 'Aarav Sharma', scoreWickets: 2 });
const bowled = ball({ wicket: true, wicketKind: 'bowled', playerOut: 'Aarav Sharma', scoreWickets: 2 });

const ok = (line, b) => {
  const r = checkLine(line, b);
  assert.equal(r.ok, true, `should be accepted: "${line}" (${r.reason})`);
  return r.line;
};
const bad = (line, b, reason) => {
  const r = checkLine(line, b);
  assert.equal(r.ok, false, `should be rejected: "${line}"`);
  if (reason) assert.equal(r.reason, reason, `"${line}"`);
};

describe('lines that are true to the ball are accepted', () => {
  it('a four, a six, a single, a dot, a wide', () => {
    ok('FOUR! Aarav Sharma finds the gap off Harsh Balaji. 28/1.', four);
    ok('Aarav Sharma launches Harsh Balaji over the rope for a six. 30/1.', six);
    ok('Aarav Sharma nudges a single off Balaji.', single);
    ok('Harsh Balaji keeps Sharma quiet with a dot ball.', dot);
    ok('Wide from Harsh Balaji, an extra run for Mumbai Mavericks.', wide);
  });

  it('a wicket that names the batter who is out and how', () => {
    ok('Caught! Aarav Sharma finds the fielder off Harsh Balaji. 24/2.', caught);
    ok('Harsh Balaji bowls him! Aarav Sharma is bowled. 24/2.', bowled);
  });

  it('first names, surnames, the other batter and the batting team are all fine', () => {
    ok('Aarav defends against Balaji.', dot);
    ok('Iyer watches from the other end as Sharma defends.', dot);
    ok('Mumbai Mavericks tick along as Sharma takes a single.', single);
  });

  it('cricket words that contain "wicket" or "bowled" are not mistaken for a dismissal', () => {
    ok('Aarav Sharma drives it through midwicket for a single.', single);
    ok('Sharma pushes to mid-wicket, one run, Harsh Balaji bowled it full.', single);
    ok('The wicketkeeper gathers cleanly and Sharma defends.', dot);
  });

  it('strips the quotes and spaces a model likes to add', () => {
    assert.equal(ok('  "Aarav Sharma defends against Harsh Balaji."  ', dot), 'Aarav Sharma defends against Harsh Balaji.');
  });

  it('the built-in template always passes the same check (so the two can never disagree)', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const rng = mulberry32(seed);
      let state = initialState();
      for (let i = 0; i < 100; i++) {
        const r = step(state, rng, { overs: 10 });
        state = r.state;
        const b = { ...r.ball, seq: i, matchId: 'demo' };
        const line = templateLine(b);
        const result = checkLine(line, b);
        assert.equal(result.ok, true, `template rejected: "${line}" (${result.reason})`);
      }
    }
  });
});

describe('the wrong people', () => {
  it('another player who is not in this ball', () => {
    bad('Yash Deshmukh looks on as Aarav Sharma defends.', dot, 'wrong-name');
    bad('Aarav Sharma defends, and Kabir Malhotra waits his turn.', dot, 'wrong-name');
  });
  it('by surname only', () => {
    bad('Deshmukh would have been proud of that, says Sharma.', dot, 'wrong-name');
  });
  it('the fielding team named as the batting team', () => {
    bad('Chennai Chargers cruise along as Aarav Sharma defends.', dot, 'wrong-name');
  });
  it('a line that names nobody from the ball', () => {
    bad('What a delivery!', dot, 'no-name');
    bad('Dot ball, no run.', dot, 'no-name');
  });
  it('a line that gives the shot to the bowler or the other batter only', () => {
    ok('Harsh Balaji is on target again.', dot); // naming the bowler alone is enough
    bad('Rohan Iyer is not involved.', dot, 'no-name'); // the non-striker alone is not
  });
});

describe('the wrong numbers', () => {
  it('a number that is not in the data', () => {
    bad('Aarav Sharma defends at 147 kph.', dot, 'wrong-number');
  });
  it('a number that IS somewhere in the data but is not the runs on this ball', () => {
    // The over is 3.2, so "2" is in the facts, but this ball scored 1.
    bad('Aarav Sharma takes 2 runs off Harsh Balaji.', single, 'wrong-number');
    bad('Aarav Sharma takes two runs off Harsh Balaji.', single, 'wrong-number');
    ok('Aarav Sharma takes 1 run off Harsh Balaji.', single);
    ok('Aarav Sharma takes one run off Harsh Balaji.', single);
  });
  it('the wrong number of wickets', () => {
    bad('Aarav Sharma defends, with Mumbai Mavericks now 3 wickets down.', dot, 'wrong-number'); // it is 1
    ok('Aarav Sharma defends, with Mumbai Mavericks 1 wicket down.', dot);
  });
  it('the wrong score', () => {
    bad('Aarav Sharma defends as Mumbai Mavericks move to 99/1.', dot, 'wrong-number');
    ok('Aarav Sharma defends as Mumbai Mavericks sit on 24/1.', dot);
  });
});

describe('the wrong outcome', () => {
  it('a six or a four claimed for a ball that was not one', () => {
    bad('Aarav Sharma smashes it for a six.', four, 'wrong-outcome');
    bad('Aarav Sharma hits a six off Harsh Balaji.', single, 'wrong-outcome');
    bad('Aarav Sharma pierces the gap for a four.', single, 'wrong-outcome');
    bad('Aarav Sharma hits a four.', six, 'wrong-outcome');
  });
  it('a boundary claimed for a ball that did not reach one', () => {
    bad('Aarav Sharma races to the boundary.', single, 'wrong-outcome');
    ok('Aarav Sharma races to the boundary.', four);
    ok('Aarav Sharma sends it over the boundary rope.', six);
  });
  it('a wicket claimed for a ball with no wicket', () => {
    bad('Harsh Balaji traps Aarav Sharma lbw!', dot, 'wrong-outcome');
    bad('Aarav Sharma is caught off Harsh Balaji.', single, 'wrong-outcome');
    bad('Aarav Sharma is clean bowled by Harsh Balaji.', four, 'wrong-outcome');
    bad('Harsh Balaji takes the wicket of Aarav Sharma.', dot, 'wrong-outcome');
  });
  it('a wicket ball that does not say so, or does not name the batter who is out', () => {
    bad('Aarav Sharma defends against Harsh Balaji.', caught, 'wrong-outcome');
    bad('Gone! Harsh Balaji strikes with the ball.', caught, 'wrong-outcome');
    bad('Gone! Rohan Iyer is out, caught off Harsh Balaji.', caught, 'wrong-outcome');
  });
  it('the wrong way of getting out', () => {
    bad('Harsh Balaji bowls him! Aarav Sharma is bowled.', caught, 'wrong-outcome');
    bad('Caught! Aarav Sharma finds the fielder.', bowled, 'wrong-outcome');
    bad('Out! Aarav Sharma is run out.', caught, 'wrong-outcome');
  });
  it('a dot ball that was not, or a single that was not', () => {
    bad('A dot ball from Harsh Balaji, Aarav Sharma defends.', single, 'wrong-outcome');
    bad('Aarav Sharma pushes a single.', dot, 'wrong-outcome');
    bad('A couple of runs for Aarav Sharma.', single, 'wrong-outcome');
    ok('Not a single run for Aarav Sharma off Harsh Balaji.', dot);
  });
  it('extras named when there were none', () => {
    bad('Wide! Harsh Balaji strays.', dot, 'wrong-outcome');
    bad('No ball from Harsh Balaji!', dot, 'wrong-outcome');
    bad('Leg bye off the pads of Aarav Sharma.', dot, 'wrong-outcome');
    ok('Harsh Balaji bowls it wide of off stump and Aarav Sharma leaves.', dot); // "wide of" is just a place
  });
  it('a wide that is described as a shot', () => {
    bad('Aarav Sharma hits a four off a wide.', wide, 'wrong-outcome');
  });
});

describe('the shape of the line', () => {
  it('rejects empty, several lines, and very long ones', () => {
    bad('', dot, 'empty');
    bad('  "" ', dot, 'empty');
    bad('Aarav Sharma defends.\nHarsh Balaji frowns.', dot, 'multi-line');
    bad(`Aarav Sharma defends ${'and defends '.repeat(30)}`, dot, 'too-long');
  });
  it('rejects text that is not a string', () => {
    bad(undefined, dot, 'empty');
    bad(42, dot, 'empty');
  });
});
