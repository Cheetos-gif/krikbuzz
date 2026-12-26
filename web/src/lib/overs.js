// When does an over lock for predictions? An over locks on its FIRST DELIVERY, and a wide or a no-ball is a
// delivery: it belongs to the over it opens (the server numbers a ball's over before the ball is bowled, so a
// wide bowled right after the sixth legal ball already carries the next over's number). So:
//   - any delivery of an over exists  -> that over is locked
//   - otherwise it is open, and it locks after this many MORE LEGAL balls, then the delivery that opens it.
//     0 means "the very next delivery locks it".
// This is only a guide for the fan. The server always has the final say (a late pick is answered with 409).

// `lastBall`: the newest delivery we have (or null). `target`: the over a fan wants, { innings, over } (over from 0).
// Returns { locked: true } or { locked: false, balls } where `balls` is a number, or null when it cannot be known
// (an innings that has not been reached yet: the one before it may end early, on wickets).
export function lockInfo(lastBall, target) {
  if (!lastBall) return { locked: false, balls: 6 * target.over };

  if (lastBall.innings === target.innings) {
    // An innings that has ended takes no more predictions, and an over that has started is locked.
    if (lastBall.inningsEnd || lastBall.over >= target.over) return { locked: true };
    return { locked: false, balls: 6 * target.over - lastBall.legalBalls };
  }

  // A different innings. It is only known to start from the first ball when the last innings has just ended
  // (innings 1 to 2 in the same match, or innings 2 to the next match's innings 1).
  const nextInnings = lastBall.innings === 1 ? 2 : 1;
  if (lastBall.inningsEnd && target.innings === nextInnings) return { locked: false, balls: 6 * target.over };
  return { locked: false, balls: null };
}

export function locksText(info) {
  if (info.locked) return 'Locked';
  if (info.balls === null) return 'Locks when the over starts';
  if (info.balls === 0) return 'Locks next ball';
  return `Locks in ${info.balls} ball${info.balls === 1 ? '' : 's'}`;
}
