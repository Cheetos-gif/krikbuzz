// The giant number on an Ask answer. The API returns only { answer, source }, so the number is picked out of the
// sentence. A wrong giant number is worse than none, so every doubtful case returns null and the answer is just text.
// Rules (docs/redesign/DESIGN.md section 7):
//   1. no number for a refusal or an "AI unavailable" answer
//   2. no number when the answer starts with "After " (the last-ball answer: "After 5.4 overs: Iyer against Balaji, ...")
//   3. if the answer has scores like "38/1", use the LAST one (during a chase the score answer names the first innings first)
//   4. otherwise the first number, unless it comes straight after a colon, as in "(fours: 4, sixes: 2)": that is one
//      of a list of figures, not the answer
const SCORE = /\b\d+\/\d+\b/g;
const NUMBER = /\d+(?:\.\d+)?/;

export function askNumeral(answer, source) {
  if (typeof answer !== 'string' || source === 'refusal' || source === 'fallback') return null;
  if (answer.startsWith('After ')) return null;
  const scores = answer.match(SCORE);
  if (scores) return scores.at(-1);
  const first = NUMBER.exec(answer);
  if (!first) return null;
  if (/:\s*$/.test(answer.slice(0, first.index))) return null;
  return first[0];
}

// Four characters or fewer fit at the full size; "142/10" and the like need the smaller one.
export const numeralSize = (numeral) => (numeral.length > 3 ? 'small' : 'large');
