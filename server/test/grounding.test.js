import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { allowedNumbers, isGrounded, numbersIn, ungroundedNumbers } from '../src/services/grounding.js';

describe('numbersIn', () => {
  it('finds digits, decimals and thousands separators', () => {
    assert.deepEqual(numbersIn('45/3 after 7.2 overs, rate 6.25, 1,200 fans'), [45, 3, 7.2, 6.25, 1200]);
  });

  it('finds number words, including composites like twenty-five', () => {
    assert.ok(numbersIn('That is SIX').includes(6));
    assert.ok(numbersIn('twenty-five').includes(25));
    assert.ok(!numbersIn('twenty-five').includes(20));
    assert.deepEqual(numbersIn('He hit six fours and twenty-five runs, then fifty').sort((a, b) => a - b), [6, 25, 50]);
  });

  it('treats "one" as a number only next to a cricket noun', () => {
    assert.deepEqual(numbersIn('one of the best innings'), []);
    assert.deepEqual(numbersIn('one wicket and one run'), [1, 1]);
  });

  it('finds nothing in plain words', () => {
    assert.deepEqual(numbersIn('What a lovely cover drive from Aarav'), []);
  });
});

describe('grounding check', () => {
  const facts = { score: '45/3', overs: '7.2', topScorer: { name: 'Aarav Sharma', runs: 31 } };

  it('collects every number in the data', () => {
    assert.deepEqual([...allowedNumbers(facts)].sort((a, b) => a - b), [3, 7.2, 31, 45]);
  });

  it('accepts text whose numbers all come from the data', () => {
    assert.equal(isGrounded('Aarav Sharma has 31, and they are 45/3 after 7.2 overs', facts), true);
    assert.equal(isGrounded('A wicket falls', facts), true);
  });

  it('rejects an invented number and names it', () => {
    assert.deepEqual(ungroundedNumbers('Aarav has 32 runs', facts), [32]);
    assert.deepEqual(ungroundedNumbers('They will finish on 187', facts), [187]);
  });

  it('rejects an invented number written as a word', () => {
    assert.deepEqual(ungroundedNumbers('He has hit nine sixes', facts), [9]);
    assert.equal(isGrounded('He has hit three wickets', facts), true); // 3 is in the data
  });

  it('compares numbers by value, so 7.20 matches 7.2', () => {
    assert.equal(isGrounded('7.20 overs', facts), true);
  });
});
