import { describe, expect, it } from 'vitest';
import { ballAt, ballSymbol, ballWords, chaseOf, isNotable, openOvers, oversLabel } from '../lib/format.js';

const ball = (extra = {}) => ({ seq: 1, innings: 1, over: 2, ballInOver: 3, legal: true, batRuns: 0, extras: 0, extraType: null, runs: 0, wicket: false, wicketKind: null, playerOut: null, scoreRuns: 20, scoreWickets: 1, legalBalls: 15, target: null, inningsEnd: false, ...extra });

describe('overs', () => {
  it('writes overs the way cricket does', () => {
    expect(oversLabel(0)).toBe('0.0');
    expect(oversLabel(23)).toBe('3.5');
    expect(oversLabel(60)).toBe('10.0');
  });
});

describe('what a ball looks like', () => {
  it('uses the short symbol in the over strip and plain words for screen readers', () => {
    expect([ball(), ball({ batRuns: 4, runs: 4 }), ball({ batRuns: 6, runs: 6 })].map(ballSymbol)).toEqual(['0', '4', '6']);
    expect(ballSymbol(ball({ wicket: true }))).toBe('W');
    expect(ballSymbol(ball({ extraType: 'wide', extras: 1, runs: 1, legal: false }))).toBe('Wd');
    expect(ballSymbol(ball({ extraType: 'noball', extras: 1, batRuns: 4, runs: 5, legal: false }))).toBe('Nb4');
    expect(ballWords(ball({ batRuns: 6, runs: 6 }))).toBe('Six');
    expect(ballWords(ball({ wicket: true, playerOut: 'Aarav Sharma', wicketKind: 'bowled' }))).toBe('Wicket: Aarav Sharma bowled');
    expect(ballWords(ball({ batRuns: 1, runs: 1 }))).toBe('1 run');
  });

  it('is notable only for wickets, boundaries, the end of an over and the end of an innings', () => {
    expect(isNotable(ball())).toBe(false);
    expect(isNotable(ball({ batRuns: 4 }))).toBe(true);
    expect(isNotable(ball({ wicket: true }))).toBe(true);
    expect(isNotable(ball({ ballInOver: 6 }))).toBe(true);
    expect(isNotable(ball({ ballInOver: 6, legal: false }))).toBe(false); // a wide is not the end of an over
    expect(isNotable(ball({ inningsEnd: true }))).toBe(true);
  });
});

describe('the chase line', () => {
  it('is worked out from the ball itself', () => {
    expect(chaseOf(ball(), 10)).toBeNull();
    const c = chaseOf(ball({ target: 81, scoreRuns: 41, legalBalls: 20 }), 10);
    expect(c).toMatchObject({ target: 81, needed: 40, ballsLeft: 40 });
    expect(c.requiredRate).toBeCloseTo(6, 5);
  });
  it('never goes negative or divides by zero', () => {
    expect(chaseOf(ball({ target: 30, scoreRuns: 35, legalBalls: 60 }), 10)).toMatchObject({ needed: 0, ballsLeft: 0, requiredRate: null });
  });
});

describe('which overs can still be predicted', () => {
  it('opens every over after the one in progress', () => {
    expect(openOvers(ball({ over: 2 }), 10)).toEqual({ innings: 1, overs: [3, 4, 5] });
  });
  it('stops at the last over of the innings', () => {
    expect(openOvers(ball({ over: 8 }), 10).overs).toEqual([9]);
    expect(openOvers(ball({ over: 9 }), 10).overs).toEqual([]);
  });
  it('opens the whole next innings once one ends', () => {
    expect(openOvers(ball({ innings: 1, inningsEnd: true, over: 9 }), 10)).toEqual({ innings: 2, overs: [0, 1, 2] });
  });
  it('opens the first overs before any ball has been bowled', () => {
    expect(openOvers(null, 10)).toEqual({ innings: 1, overs: [0, 1, 2] });
  });
});

describe('where a delivery sits in the match', () => {
  it('writes over and ball the way a scorer does, counting overs from 0', () => {
    expect(ballAt(ball({ over: 5, ballInOver: 6 }))).toBe('5.6');
    expect(ballAt(ball({ over: 0, ballInOver: 1 }))).toBe('0.1');
  });

  it('writes a wide as the ball it comes before, including right after the sixth ball of an over', () => {
    expect(ballAt(ball({ over: 2, ballInOver: 3, legal: false }))).toBe('2.4');
    expect(ballAt(ball({ over: 3, ballInOver: 0, legal: false }))).toBe('3.1');
  });
});
