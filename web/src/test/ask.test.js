import { describe, expect, it } from 'vitest';
import { askNumeral, numeralSize } from '../lib/ask.js';

// Every answer below is a sentence built by server/src/services/ask.js (the direct answers), with its numbers filled in.
describe('the giant number on an Ask answer', () => {
  it('uses the score when the answer is a score', () => {
    expect(askNumeral('Mumbai Mavericks are 51/2 after 5.4 overs (run rate 9.00).', 'direct')).toBe('51/2');
    expect(askNumeral('Mumbai Mavericks scored 86/6 in 10 overs.', 'direct')).toBe('86/6');
  });

  it('uses the LAST score in a chase, where the first innings is named first', () => {
    const answer = 'Mumbai Mavericks scored 85/6 in 10 overs. Chennai Chargers are 38/1 after 4.2 overs (run rate 8.76).';
    expect(askNumeral(answer, 'direct')).toBe('38/1');
  });

  it('uses the first number of any other answer', () => {
    expect(askNumeral('Rohan Iyer (Mumbai Mavericks) is the top scorer in the match so far with 27 runs off 15 balls.', 'direct')).toBe('27');
    expect(askNumeral('Chennai Chargers need 35 more runs to reach the target of 86, with 26 balls left (required rate 8.08).', 'direct')).toBe('35');
    expect(askNumeral('Mumbai Mavericks have lost 2 wickets so far.', 'direct')).toBe('2');
    expect(askNumeral('The run rate for Mumbai Mavericks is 9.00.', 'direct')).toBe('9.00');
    expect(askNumeral('Mumbai Mavericks have faced 5.4 overs out of 10.', 'direct')).toBe('5.4');
    expect(askNumeral('Rohan Iyer has 0 runs off 3 balls (fours: 0, sixes: 0, strike rate 0.00), not out.', 'direct')).toBe('0');
  });

  it('shows no number for a refusal or an AI outage, even if the sentence has digits', () => {
    expect(askNumeral("I can only answer from this match's data.", 'refusal')).toBeNull();
    expect(askNumeral('The AI helper is unavailable right now. I can still answer: the score, top scorer, best bowler, wickets, run rate, target or last ball.', 'fallback')).toBeNull();
    expect(askNumeral('Rohan Iyer has 27 runs.', 'refusal')).toBeNull();
  });

  it('shows no number for the last-ball answer', () => {
    expect(askNumeral('After 5.4 overs: Rohan Iyer against Harsh Balaji, 1 run. Mumbai Mavericks are 51/2.', 'direct')).toBeNull();
    expect(askNumeral('After 6.1 overs: Harsh Balaji dismissed Dev Patil (bowled). Mumbai Mavericks are 57/3.', 'direct')).toBeNull();
  });

  it('shows no number when the first number is one of a list ("fours: 4")', () => {
    expect(askNumeral('Mumbai Mavericks (fours: 4, sixes: 2).', 'direct')).toBeNull();
    expect(askNumeral('Mumbai Mavericks (fours: 4, sixes: 2); Chennai Chargers (fours: 1, sixes: 0).', 'direct')).toBeNull();
  });

  it('shows no number when there is none', () => {
    expect(askNumeral('There is no target yet: the first innings is still being played.', 'direct')).toBeNull();
    expect(askNumeral('The first innings has not started yet.', 'direct')).toBeNull();
    expect(askNumeral(undefined, 'direct')).toBeNull();
  });

  it('picks the small size for long numbers', () => {
    expect(numeralSize('27')).toBe('large');
    expect(numeralSize('9.00')).toBe('small');
    expect(numeralSize('51/2')).toBe('small');
    expect(numeralSize('142')).toBe('large');
  });
});
