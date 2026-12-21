// "We compute, the AI only phrases." Whatever an AI writes, every number in it must already exist
// in the data we gave it. If a number is not in the data, the AI answer is thrown away.

const UNITS = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
const TEENS = {
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const WORDS = { zero: 0, hundred: 100, ...UNITS, ...TEENS, ...TENS };

const COMPOSITE = new RegExp(`\\b(${Object.keys(TENS).join('|')})[\\s-]+(${['one', ...Object.keys(UNITS)].join('|')})\\b`, 'gi');
const WORD = new RegExp(`\\b(${Object.keys(WORDS).join('|')})\\b`, 'gi');
// "one" is an ordinary English word ("one of the best"), so it only counts as a number next to a cricket noun.
const ONE = /\bone\b(?=\s+(?:run|runs|wicket|wickets|ball|balls|over|overs|boundary|boundaries|four|six)\b)/gi;
const DIGITS = /\d+(?:\.\d+)?/g;

// Every number mentioned in a text, digits or words ("12", "3.5", "six", "twenty-five").
export function numbersIn(text) {
  let rest = String(text).replace(/(?<=\d),(?=\d{3})/g, ''); // 1,000 -> 1000
  const found = [];
  rest = rest.replace(COMPOSITE, (_, tens, unit) => {
    found.push(TENS[tens.toLowerCase()] + (unit.toLowerCase() === 'one' ? 1 : UNITS[unit.toLowerCase()]));
    return ' ';
  });
  for (const m of rest.matchAll(DIGITS)) found.push(parseFloat(m[0]));
  for (const m of rest.matchAll(WORD)) found.push(WORDS[m[1].toLowerCase()]);
  for (const _ of rest.matchAll(ONE)) found.push(1);
  return found;
}

// The set of numbers that appear anywhere in the data given to the AI.
export function allowedNumbers(facts) {
  const text = typeof facts === 'string' ? facts : JSON.stringify(facts);
  return new Set([...text.matchAll(DIGITS)].map((m) => parseFloat(m[0])));
}

// Numbers in `text` that are NOT in the data. Empty array = grounded.
export function ungroundedNumbers(text, facts) {
  const allowed = allowedNumbers(facts);
  return [...new Set(numbersIn(text).filter((n) => !allowed.has(n)))];
}

export const isGrounded = (text, facts) => ungroundedNumbers(text, facts).length === 0;
