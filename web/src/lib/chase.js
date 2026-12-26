// The line on the right of the score card's bottom edge, and the "Target 86" label at the top.
//   first innings        -> run rate
//   a chase in progress  -> "Need 35 off 26, at 8.08"
//   a chase that is over -> "Chargers won by 4 wickets", "Mavericks won by 3 runs" or "Match tied"
// A finished chase must never say "need 0 from 23 balls": once the target is reached, or the innings has ended,
// the result is what matters.
import { formatRate, runRate, teamName } from './format.js';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// `ball` is the newest ball (its snapshot has the running score and the target). `match` gives the team names.
// Returns null in the first innings, otherwise { state: 'chasing' | 'won' | 'lost' | 'tied', text, needed, ballsLeft }.
export function chaseLine(ball, match) {
  if (!ball || ball.target === null || ball.target === undefined) return null;
  const batting = teamName(match, ball.battingTeam);
  const bowling = teamName(match, ball.battingTeam === 'a' ? 'b' : 'a');
  const needed = ball.target - ball.scoreRuns;
  const ballsLeft = match.overs * 6 - ball.legalBalls;

  if (needed <= 0) {
    return { state: 'won', text: `${batting} won by ${plural(10 - ball.scoreWickets, 'wicket')}`, needed: 0, ballsLeft };
  }
  // Out of balls or wickets: the innings has ended with the target not reached.
  if (ball.inningsEnd || ballsLeft <= 0 || ball.scoreWickets >= 10) {
    const short = needed - 1; // the target is one more than the first innings score, so level is a tie
    if (short === 0) return { state: 'tied', text: 'Match tied', needed, ballsLeft };
    return { state: 'lost', text: `${bowling} won by ${plural(short, 'run')}`, needed, ballsLeft };
  }
  const rate = runRate(needed, ballsLeft);
  return { state: 'chasing', text: `Need ${needed} off ${ballsLeft}, at ${formatRate(rate)}`, needed, ballsLeft };
}
