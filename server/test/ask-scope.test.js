import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { directAnswer } from '../src/services/ask.js';
import { ungroundedNumbers } from '../src/services/grounding.js';

// The situation from the live test: Mumbai Mavericks batted first (Rohan Iyer made 42 off 23), and Chennai Chargers
// are chasing at 8/1, where Karthik Raman is the top scorer of THIS innings with 6.
const innings = (o) => ({
  innings: 1, battingTeam: 'Mumbai Mavericks', bowlingTeam: 'Chennai Chargers', status: 'completed',
  runs: 0, wickets: 0, overs: '0.0', oversPerSide: 10, runRate: 0, extras: 0, fours: 0, sixes: 0,
  batters: [], bowlers: [], topScorer: null, bestBowler: null, ...o,
});
const facts = {
  innings: [
    innings({
      innings: 1, runs: 77, wickets: 4, overs: '10.0', runRate: 7.7, fours: 6, sixes: 3, extras: 5,
      topScorer: { name: 'Rohan Iyer', runs: 42, balls: 23 },
      bestBowler: { name: 'Tanay Gokhale', wickets: 2, runsConceded: 11, overs: '2.0' },
    }),
    innings({
      innings: 2, battingTeam: 'Chennai Chargers', bowlingTeam: 'Mumbai Mavericks', status: 'in progress',
      runs: 8, wickets: 1, overs: '2.1', runRate: 3.69, fours: 1, sixes: 0, extras: 1,
      topScorer: { name: 'Karthik Raman', runs: 6, balls: 5 },
      bestBowler: { name: 'Harsh Balaji', wickets: 1, runsConceded: 3, overs: '1.0' },
    }),
  ],
  chase: { battingTeam: 'Chennai Chargers', target: 78, runsNeeded: 70, ballsLeft: 107, requiredRate: 3.93 },
  lastBall: null,
};
const ask = (q, f = facts) => directAnswer(q, f);

describe('"this innings" means the innings being played now', () => {
  for (const q of ['Who is the top scorer in this innings?', 'top scorer in the current innings', 'Who is the highest scorer this innings?']) {
    it(`"${q}"`, () => {
      const a = ask(q);
      assert.match(a, /Karthik Raman \(Chennai Chargers\) is the top scorer in this innings with 6 runs off 5 balls\./);
      assert.doesNotMatch(a, /Rohan Iyer|42/, 'the first innings must not leak in');
    });
  }

  it('the best bowler of this innings is the bowler of this innings', () => {
    const a = ask('Who is the best bowler in this innings?');
    assert.match(a, /Harsh Balaji \(Mumbai Mavericks\) is the best bowler in this innings with 1 wicket for 3 runs in 1\.0 overs\./);
    assert.doesNotMatch(a, /Tanay Gokhale/);
  });

  it('also scopes the other innings questions: score, boundaries, extras', () => {
    assert.equal(ask('What is the score this innings?'), 'Chennai Chargers are 8/1 after 2.1 overs (run rate 3.69).');
    assert.match(ask('How many fours in this innings?'), /Chennai Chargers \(fours: 1, sixes: 0\)/);
    assert.doesNotMatch(ask('How many fours in this innings?'), /Mumbai/);
    assert.match(ask('How many extras this innings?'), /Chennai Chargers have 1 extra so far\./);
  });
});

describe('"first" and "second" innings, and team names, pick that innings', () => {
  it('first innings', () => {
    assert.match(ask('Who is the top scorer in the first innings?'), /Rohan Iyer \(Mumbai Mavericks\) is the top scorer in the first innings with 42 runs off 23 balls\./);
    assert.match(ask('top scorer 1st innings'), /Rohan Iyer/);
  });
  it('second innings', () => {
    assert.match(ask('Who is the top scorer in the second innings?'), /Karthik Raman \(Chennai Chargers\) is the top scorer in the second innings with 6 runs/);
  });
  it('a team name means the innings that team batted', () => {
    assert.match(ask('Who is the top scorer for Chennai Chargers?'), /Karthik Raman \(Chennai Chargers\) is the top scorer in Chennai Chargers' innings with 6 runs/);
    assert.match(ask('Who is the top scorer for Mumbai Mavericks?'), /Rohan Iyer \(Mumbai Mavericks\) is the top scorer in Mumbai Mavericks' innings with 42 runs/);
  });
  it('a team name for a bowler question means the bowling side of that team', () => {
    assert.match(ask('Who is the best bowler for Mumbai Mavericks?'), /Harsh Balaji \(Mumbai Mavericks\) is the best bowler for Mumbai Mavericks with 1 wicket/);
    assert.match(ask('Who is the best bowler for Chennai Chargers?'), /Tanay Gokhale \(Chennai Chargers\)/);
  });
  it('a team that has not batted yet is said plainly', () => {
    const firstOnly = { ...facts, innings: [facts.innings[0]], chase: null };
    assert.equal(ask('Who is the top scorer for Chennai Chargers?', firstOnly), 'Chennai Chargers have not batted yet.');
  });
});

describe('no innings mentioned means the whole match, and the answer says so', () => {
  it('top scorer', () => {
    const a = ask('Who is the top scorer?');
    assert.match(a, /Rohan Iyer \(Mumbai Mavericks\) is the top scorer in the match so far with 42 runs off 23 balls\./);
  });
  it('best bowler', () => {
    assert.match(ask('Who is the best bowler?'), /is the best bowler in the match so far with/);
  });
  it('is still the whole match when only the first innings has been played', () => {
    const firstOnly = { ...facts, innings: [{ ...facts.innings[0], status: 'in progress' }], chase: null };
    assert.match(ask('Who is the top scorer?', firstOnly), /Rohan Iyer \(Mumbai Mavericks\) is the top scorer in the match so far/);
    assert.match(ask('Who is the top scorer in this innings?', firstOnly), /Rohan Iyer \(Mumbai Mavericks\) is the top scorer in this innings/);
  });
});

describe('score and chase together', () => {
  it('"the score and the required run rate" gives the score AND the chase', () => {
    const a = ask('What is the score and the required run rate?');
    assert.match(a, /Chennai Chargers are 8\/1 after 2\.1 overs/);
    assert.match(a, /need 70 more runs to reach the target of 78, with 107 balls left \(required rate 3\.93\)/);
  });
  it('asking for the required rate alone, or the target alone, still gives only the chase', () => {
    assert.doesNotMatch(ask('What is the required run rate?'), /8\/1/);
    assert.doesNotMatch(ask('What is the target?'), /8\/1/);
    assert.match(ask('What is the target?'), /target of 78/);
  });
  it('before the chase begins it gives the score and says there is no target yet', () => {
    const firstOnly = { ...facts, innings: [{ ...facts.innings[0], status: 'in progress', runs: 40, wickets: 2, overs: '5.0', runRate: 8 }], chase: null };
    const a = ask('score and target please', firstOnly);
    assert.match(a, /Mumbai Mavericks are 40\/2 after 5\.0 overs/);
    assert.match(a, /There is no target yet/);
  });
});

describe('every new answer only uses numbers that are in the data', () => {
  const questions = [
    'Who is the top scorer in this innings?', 'Who is the top scorer in the first innings?', 'Who is the top scorer?',
    'Who is the top scorer for Chennai Chargers?', 'Who is the best bowler in this innings?', 'Who is the best bowler?',
    'What is the score and the required run rate?', 'What is the score this innings?',
  ];
  for (const q of questions) {
    it(q, () => assert.deepEqual(ungroundedNumbers(ask(q), facts), []));
  }
});
