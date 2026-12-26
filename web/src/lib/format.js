// Small pure helpers shared by the views.

// Overs the way cricket writes them: 23 legal balls is "3.5".
export const oversLabel = (legalBalls) => `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;

export const runRate = (runs, legalBalls) => (legalBalls === 0 ? 0 : (runs * 6) / legalBalls);

export const formatRate = (rate) => (Number.isFinite(rate) ? rate.toFixed(2) : '0.00');

// The server numbers overs from 0 (ball 12.3 is in over 12). People count from 1.
export const overNumber = (over) => over + 1;

export const teamName = (match, side) => (side === 'a' ? match?.teamA : match?.teamB) ?? (side === 'a' ? 'Team A' : 'Team B');

// What a ball looks like in the over strip: "0", "1", "4", "6", "W", "Wd", "Nb", "Lb".
export function ballSymbol(ball) {
  if (ball.wicket) return 'W';
  if (ball.extraType === 'wide') return ball.runs > 1 ? `Wd${ball.runs - 1}` : 'Wd';
  if (ball.extraType === 'noball') return ball.batRuns > 0 ? `Nb${ball.batRuns}` : 'Nb';
  if (ball.extraType === 'legbye') return 'Lb';
  return String(ball.batRuns);
}

// The same ball in words, for screen readers and for the feed.
export function ballWords(ball) {
  if (ball.wicket) return `Wicket: ${ball.playerOut} ${ball.wicketKind}`;
  if (ball.extraType === 'wide') return 'Wide';
  if (ball.extraType === 'noball') return ball.batRuns > 0 ? `No ball and ${ball.batRuns} off the bat` : 'No ball';
  if (ball.extraType === 'legbye') return 'Leg bye';
  if (ball.batRuns === 6) return 'Six';
  if (ball.batRuns === 4) return 'Four';
  if (ball.batRuns === 0) return 'Dot ball';
  return ball.batRuns === 1 ? '1 run' : `${ball.batRuns} runs`;
}

export const isNotable = (ball) => ball.wicket || ball.batRuns >= 4 || ball.inningsEnd || (ball.legal && ball.ballInOver === 6);

// Runs needed and the required rate, worked out from a ball's own snapshot, so the chase line updates
// on every ball with no extra request.
export function chaseOf(ball, oversPerSide) {
  if (!ball || ball.target === null) return null;
  const needed = Math.max(0, ball.target - ball.scoreRuns);
  const left = oversPerSide * 6 - ball.legalBalls;
  return { target: ball.target, needed, ballsLeft: left, requiredRate: left > 0 ? (needed * 6) / left : null };
}

// Which overs a fan may still predict: every over after the one in progress, because an over locks the
// moment its first ball (even a wide) is saved. Looks at the last ball, so it is right without a request.
export function openOvers(lastBall, oversPerSide, count = 3) {
  if (!lastBall) return { innings: 1, overs: Array.from({ length: Math.min(count, oversPerSide) }, (_, i) => i) };
  let innings = lastBall.innings;
  let first = lastBall.over + 1;
  if (lastBall.inningsEnd) {
    // The next ball starts a fresh innings (or the next match), so its overs are all still open.
    innings = lastBall.innings === 1 ? 2 : 1;
    first = 0;
  }
  const overs = [];
  for (let o = first; o < oversPerSide && overs.length < count; o++) overs.push(o);
  return { innings, overs };
}

// The deliveries of the over the newest ball belongs to (a wide or no-ball is part of the over it was bowled in).
export function overBalls(balls) {
  const last = balls.at(-1);
  if (!last) return [];
  return balls.filter((b) => b.cycle === last.cycle && b.innings === last.innings && b.over === last.over);
}

// The look of a ball chip: wickets red, fours and sixes lime, extras outlined, everything else plain.
export const kindOf = (b) => (b.wicket ? 'wicket' : b.extraType ? 'extra' : b.batRuns === 6 ? 'six' : b.batRuns === 4 ? 'four' : 'plain');

// Where a delivery sits, the way a scorer writes it: over 5, ball 6 is "5.6". Overs count from 0 here, like the server
// (a feed row says "5.6" under the heading "Over 6"). A wide or no-ball is written as the ball it precedes, because
// the legal ball that follows takes the same number.
export const ballAt = (b) => `${b.over}.${b.legal ? b.ballInOver : b.ballInOver + 1}`;
