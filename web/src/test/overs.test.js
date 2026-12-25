import { describe, expect, it } from 'vitest';
import { lockInfo, locksText } from '../lib/overs.js';

// A delivery the way the server sends it. `over` counts from 0 and is worked out BEFORE the ball, so a wide
// bowled as the first delivery of over 6 already belongs to over 6 (ballInOver 0, legalBalls unchanged).
const delivery = (o) => ({ cycle: 1, innings: 1, legal: true, inningsEnd: false, ...o });
describe('lockInfo: when does an over lock?', () => {
  it('locks on the first delivery of the over, even when that delivery is a wide', () => {
    // 6 legal balls done (over 5 finished), then a wide opens over 6. legalBalls stays 36.
    const wide = delivery({ over: 6, legal: false, legalBalls: 36 });
    expect(lockInfo(wide, { innings: 1, over: 6 })).toEqual({ locked: true });
    // the over after it has not started: 6 legal balls to go, and the wide does not change that
    expect(lockInfo(wide, { innings: 1, over: 7 })).toEqual({ locked: false, balls: 6 });
  });

  it('locks on a no-ball that opens the over, and on any later delivery of it', () => {
    const noBall = delivery({ over: 3, legal: false, legalBalls: 18 });
    expect(lockInfo(noBall, { innings: 1, over: 3 })).toEqual({ locked: true });
    const midOver = delivery({ over: 3, legalBalls: 21 });
    expect(lockInfo(midOver, { innings: 1, over: 3 })).toEqual({ locked: true });
  });

  it('at an over boundary the next over is still open but locks on the very next delivery', () => {
    const sixthBall = delivery({ over: 5, legalBalls: 36 });
    expect(lockInfo(sixthBall, { innings: 1, over: 5 })).toEqual({ locked: true }); // the over just played
    expect(lockInfo(sixthBall, { innings: 1, over: 6 })).toEqual({ locked: false, balls: 0 });
  });

  it('counts the balls left until a LATER over, not just the next one', () => {
    const fiveFour = delivery({ over: 5, legalBalls: 34 }); // 5.4: two balls left in over 5
    expect(lockInfo(fiveFour, { innings: 1, over: 6 })).toEqual({ locked: false, balls: 2 });
    expect(lockInfo(fiveFour, { innings: 1, over: 7 })).toEqual({ locked: false, balls: 8 });
    expect(lockInfo(fiveFour, { innings: 1, over: 9 })).toEqual({ locked: false, balls: 20 });
  });

  it('extras in the current over do not change the count, only legal balls do', () => {
    const afterWideAndSix = delivery({ over: 5, legalBalls: 32, legal: false });
    expect(lockInfo(afterWideAndSix, { innings: 1, over: 6 })).toEqual({ locked: false, balls: 4 });
  });

  it('at the innings break every over of the next innings is open, counted from the first ball', () => {
    const lastOfInnings = delivery({ over: 9, legalBalls: 60, inningsEnd: true });
    expect(lockInfo(lastOfInnings, { innings: 2, over: 0 })).toEqual({ locked: false, balls: 0 });
    expect(lockInfo(lastOfInnings, { innings: 2, over: 2 })).toEqual({ locked: false, balls: 12 });
    // the innings that just ended can no longer be predicted
    expect(lockInfo(lastOfInnings, { innings: 1, over: 9 })).toEqual({ locked: true });
  });

  it('after the second innings the next match starts again at the first ball of innings 1', () => {
    const matchEnd = delivery({ innings: 2, over: 9, legalBalls: 60, inningsEnd: true });
    expect(lockInfo(matchEnd, { innings: 1, over: 1 })).toEqual({ locked: false, balls: 6 });
  });

  it('says "unknown" for an innings that has not been reached yet, and before any ball', () => {
    const midFirst = delivery({ over: 4, legalBalls: 27 });
    expect(lockInfo(midFirst, { innings: 2, over: 0 })).toEqual({ locked: false, balls: null }); // the first innings may end early
    expect(lockInfo(null, { innings: 1, over: 2 })).toEqual({ locked: false, balls: 12 });
  });
});

describe('locksText', () => {
  it('uses plain words for the three cases', () => {
    expect(locksText({ locked: true })).toBe('Locked');
    expect(locksText({ locked: false, balls: 0 })).toBe('Locks next ball');
    expect(locksText({ locked: false, balls: 1 })).toBe('Locks in 1 ball');
    expect(locksText({ locked: false, balls: 14 })).toBe('Locks in 14 balls');
    expect(locksText({ locked: false, balls: null })).toBe('Locks when the over starts');
  });
});
