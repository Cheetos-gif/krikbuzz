// "We compute, the AI only phrases." Before an AI commentary line is saved, it is checked against the ONE ball it is
// about. A line that fails any check is thrown away and the built-in template stays. Four checks, in this order:
//   1. shape:    one plain line, not empty, not long
//   2. numbers:  every number is in that ball's own data, and a number next to "runs" or "wickets" is the RIGHT one
//   3. people:   only people (and the batting team) from that ball, and at least the batter or the bowler is named
//   4. outcome:  no six, four, boundary, wicket, wide, no-ball, leg bye, single or dot ball unless the ball was one
// The checks are deliberately strict. A good line that is rejected costs nothing (the template reads fine); a wrong
// line that is accepted tells a fan something false.
import { formatOvers } from '../scorecard.js';
import { TEAMS } from '../sim/teams.js';
import { isGrounded, numbersIn } from './grounding.js';

// Everything the AI (and the checks) may know about a ball.
export function ballFacts(ball) {
  return {
    over: formatOvers(ball.legalBalls),
    battingTeam: TEAMS[ball.battingTeam].name,
    batter: ball.batter,
    nonStriker: ball.nonStriker,
    bowler: ball.bowler,
    runsOffTheBat: ball.batRuns,
    extras: ball.extras,
    extraType: ball.extraType,
    totalRunsOnThisBall: ball.runs,
    legalDelivery: ball.legal,
    wicket: ball.wicket,
    wicketKind: ball.wicketKind,
    batterOut: ball.playerOut,
    score: `${ball.scoreRuns}/${ball.scoreWickets}`,
    target: ball.target,
    inningsOver: ball.inningsEnd,
  };
}

// ---- who is named ---------------------------------------------------------------------------------------------
const words = (text) => text.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 3);
const everyone = Object.values(TEAMS).flatMap((t) => t.players);
const tokenOwners = new Map(); // a name word -> the players who have it
for (const player of everyone) for (const w of words(player)) tokenOwners.set(w, [...(tokenOwners.get(w) ?? []), player]);
// "Sharma" alone names Aarav Sharma only if no one else is called Sharma.
const playerPatterns = everyone.map((name) => {
  const unique = words(name).filter((w) => tokenOwners.get(w).length === 1);
  return { name, pattern: new RegExp(`\\b(?:${[name.toLowerCase(), ...unique].join('|')})\\b`, 'i') };
});
const teamWords = Object.fromEntries(Object.entries(TEAMS).map(([id, t]) => [id, words(t.name)]));
const mentionsAny = (text, list) => list.some((w) => new RegExp(`\\b${w}\\b`, 'i').test(text));

// ---- what is claimed ------------------------------------------------------------------------------------------
const NUMBER_WORD = '(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)';
const RUNS_CLAIM = new RegExp(`\\b${NUMBER_WORD}\\s+(?:more\\s+|extra\\s+)?runs?\\b`, 'gi');
const WICKETS_CLAIM = new RegExp(`\\b${NUMBER_WORD}\\s+wickets?\\b`, 'gi');

const SIX = /\b(?:six|sixes|sixer|maximum)\b/;
const FOUR = /\b(?:four|fours)\b/;
const BOUNDARY = /\b(?:boundary|boundaries|fence|rope)\b/;
// Words that say a batter got out. Used both ways: forbidden on a ball with no wicket, required on one with a wicket.
const DISMISSED = /\b(?:wickets?|lbw|stumped|stumping|dismiss\w*|run[- ]?out|caught|clean[- ]?bowled|(?:is|was|been|gets|got) bowled|bowled (?:him|out|over)|trapped|departs?|sent packing|walks? back|(?:has|is|are) gone)\b/;
const WICKET_SAID = /\b(?:out|wickets?|bowled|caught|lbw|stumped|dismiss\w*|run[- ]?out|gone|departs?|trapped|falls?|walks?|removed|sent|strikes?|breaks?|castled|pavilion|plumb)\b/;
const WIDE = /\bwides?\b(?!\s+(?:of|outside|open|ranging|range|angle|on|mid|long))/;
const NOBALL = /\bno[- ]?balls?\b/;
const LEGBYE = /\bleg[- ]?byes?\b/;
const DOT = /\bdot\b|\bno runs?\b/;
const SINGLE = /(?<!not a )(?<!not one )\bsingle\b/;
const COUPLE = /\bcouple of runs\b|\bdouble\b/;
// How a line says a batter was dismissed, so it can be compared with how it really happened.
const WAYS = {
  bowled: /\b(?:clean[- ]?bowled|(?:is|was|gets|got|been) bowled|bowled (?:him|out|over)|castled)\b|\bbowled!/,
  caught: /\bcaught\b/,
  lbw: /\blbw\b|\bleg before\b|\btrapped\b/,
  'run out': /\brun[- ]?out\b/,
  stumped: /\bstumped\b|\bstumping\b/,
};

const reject = (reason) => ({ ok: false, reason });

// Decide whether `text` (what the AI wrote) can be used for `ball`. Returns { ok: true, line } or { ok: false, reason }.
// reason is one of: empty, multi-line, too-long, wrong-number, wrong-name, no-name, wrong-outcome.
export function checkLine(text, ball) {
  if (typeof text !== 'string') return reject('empty');
  const line = text.replace(/^["'\s]+|["'\s]+$/g, '');
  if (!line) return reject('empty');
  if (/\n/.test(line)) return reject('multi-line');
  if (line.length > 200) return reject('too-long');

  // 2. numbers
  if (!isGrounded(line, ballFacts(ball))) return reject('wrong-number');
  const claimed = (pattern) => [...line.matchAll(pattern)].map((m) => numbersIn(m[0])[0]);
  const rightRuns = new Set([ball.batRuns, ball.runs, ball.extras]);
  if (claimed(RUNS_CLAIM).some((n) => !rightRuns.has(n))) return reject('wrong-number');
  if (claimed(WICKETS_CLAIM).some((n) => n !== ball.scoreWickets)) return reject('wrong-number');

  // 3. people
  const named = new Set(playerPatterns.filter((p) => p.pattern.test(line)).map((p) => p.name));
  const mine = new Set([ball.batter, ball.nonStriker, ball.bowler, ball.playerOut].filter(Boolean));
  if ([...named].some((n) => !mine.has(n))) return reject('wrong-name');
  const otherTeam = ball.battingTeam === 'a' ? 'b' : 'a';
  if (mentionsAny(line, teamWords[otherTeam])) return reject('wrong-name');
  if (!named.has(ball.batter) && !named.has(ball.bowler) && !(ball.playerOut && named.has(ball.playerOut))) return reject('no-name');

  // 4. outcome. "midwicket" and "wicketkeeper" are fielding positions, and "2 wickets down" is a count of wickets
  // (already checked against the score above): none of them says a batter got out on THIS ball.
  const said = line
    .toLowerCase()
    .replace(/mid[- ]?wicket/g, ' ')
    .replace(/wicket[- ]?keeper/g, ' ')
    .replace(new RegExp(`${NUMBER_WORD}\\s+wickets?(?:\\s+(?:down|in hand|left))?`, 'g'), ' ');
  if (SIX.test(said) && ball.batRuns !== 6) return reject('wrong-outcome');
  if (FOUR.test(said) && ball.batRuns !== 4) return reject('wrong-outcome');
  if (BOUNDARY.test(said) && ball.batRuns < 4) return reject('wrong-outcome');
  if (DOT.test(said) && ball.runs !== 0) return reject('wrong-outcome');
  if (SINGLE.test(said) && ball.runs !== 1) return reject('wrong-outcome');
  if (COUPLE.test(said) && ball.runs !== 2) return reject('wrong-outcome');
  if (WIDE.test(said) && ball.extraType !== 'wide') return reject('wrong-outcome');
  if (NOBALL.test(said) && ball.extraType !== 'noball') return reject('wrong-outcome');
  if (LEGBYE.test(said) && ball.extraType !== 'legbye') return reject('wrong-outcome');

  if (ball.wicket) {
    // It must say a batter is out, name the batter who is, and not name a different way of getting out.
    if (!WICKET_SAID.test(said)) return reject('wrong-outcome');
    if (!named.has(ball.playerOut)) return reject('wrong-outcome');
    const claimedWays = Object.entries(WAYS).filter(([, p]) => p.test(said)).map(([way]) => way);
    if (claimedWays.some((way) => way !== ball.wicketKind)) return reject('wrong-outcome');
  } else if (DISMISSED.test(said)) {
    return reject('wrong-outcome');
  }

  return { ok: true, line };
}
