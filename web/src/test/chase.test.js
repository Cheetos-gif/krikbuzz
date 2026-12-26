import { describe, expect, it } from 'vitest';
import { chaseLine } from '../lib/chase.js';

const match = { teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers', overs: 10 };
const ball = (o) => ({ battingTeam: 'b', target: 86, scoreRuns: 51, scoreWickets: 2, legalBalls: 34, inningsEnd: false, ...o });

describe('chaseLine', () => {
  it('is null in the first innings', () => {
    expect(chaseLine(ball({ target: null }), match)).toBeNull();
    expect(chaseLine(null, match)).toBeNull();
  });

  it('while chasing: need, balls left and the required rate', () => {
    expect(chaseLine(ball(), match)).toMatchObject({ state: 'chasing', text: 'Need 35 off 26, at 8.08', needed: 35, ballsLeft: 26 });
  });

  it('the last ball of the chase with runs still to get', () => {
    expect(chaseLine(ball({ scoreRuns: 80, legalBalls: 59 }), match).text).toBe('Need 6 off 1, at 36.00');
  });

  it('target reached: who won and by how many wickets, never "need 0"', () => {
    const r = chaseLine(ball({ scoreRuns: 86, scoreWickets: 6, legalBalls: 37, inningsEnd: true }), match);
    expect(r).toMatchObject({ state: 'won', text: 'Chennai Chargers won by 4 wickets', needed: 0 });
    expect(r.text).not.toMatch(/need/i);
    expect(chaseLine(ball({ scoreRuns: 90, scoreWickets: 9 }), match).text).toBe('Chennai Chargers won by 1 wicket');
    // the winning run need not be the end of the innings flag
    expect(chaseLine(ball({ scoreRuns: 86, inningsEnd: false }), match).state).toBe('won');
  });

  it('all out short: the other side won by the runs they were short', () => {
    const r = chaseLine(ball({ scoreRuns: 82, scoreWickets: 10, legalBalls: 37, inningsEnd: true }), match);
    expect(r).toMatchObject({ state: 'lost', text: 'Mumbai Mavericks won by 3 runs' });
  });

  it('the overs run out short', () => {
    const r = chaseLine(ball({ scoreRuns: 70, scoreWickets: 4, legalBalls: 60, inningsEnd: true }), match);
    expect(r.text).toBe('Mumbai Mavericks won by 15 runs');
    expect(r.text).not.toMatch(/need|balls/i);
  });

  it('one run short is a lost chase by 1 run, level is a tie', () => {
    expect(chaseLine(ball({ scoreRuns: 84, scoreWickets: 10, inningsEnd: true }), match).text).toBe('Mumbai Mavericks won by 1 run');
    expect(chaseLine(ball({ scoreRuns: 85, scoreWickets: 10, inningsEnd: true }), match)).toMatchObject({ state: 'tied', text: 'Match tied' });
  });

  it('names the right sides when team A is the one chasing', () => {
    expect(chaseLine(ball({ battingTeam: 'a', scoreRuns: 86, scoreWickets: 0 }), match).text).toBe('Mumbai Mavericks won by 10 wickets');
  });
});
