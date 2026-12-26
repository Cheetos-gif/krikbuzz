// The SIX and OUT takeovers of the score card. A takeover is for something that has JUST happened on screen, so it is
// shown only when exactly ONE new ball arrives right after the one already on screen, while the connection is live
// and the page is in front of the fan. Never for the balls loaded at the start, for a replay of balls missed while
// the connection was down (that arrives as several balls, or after a status change), or for a hidden page.
//   prev: the newest ball that was on screen before (null when nothing was loaded yet)
//   next: the newest ball now
export function momentFor(prev, next, { stale = false, visible = true } = {}) {
  if (!prev || !next || stale || !visible) return null;
  if (next.seq !== prev.seq + 1) return null;
  if (next.wicket) return { kind: 'out', seq: next.seq };
  if (next.batRuns === 6) return { kind: 'six', seq: next.seq };
  return null;
}

// How long the takeover stays, in ms. Under reduced motion the same card is simply drawn still for the same time.
export const MOMENT_MS = 1700;

// The line at the bottom of the takeover: the commentary when it has arrived, otherwise plain facts from the ball.
export function momentText(ball) {
  if (ball.commentary) return ball.commentary;
  if (ball.wicket) return `${ball.playerOut}: ${ball.wicketKind}.`;
  return `Six off ${ball.bowler}, hit by ${ball.batter}.`;
}
