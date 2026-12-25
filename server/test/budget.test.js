import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createBudget } from '../src/ratelimit.js';

describe('createBudget', () => {
  it('spends from both the minute and the day allowance, or from neither', () => {
    let t = 0;
    const budget = createBudget({ perMinute: 2, perDay: 3, now: () => t });
    assert.equal(budget.take(), true);
    assert.equal(budget.take(), true);
    assert.equal(budget.take(), false); // minute is full
    assert.equal(budget.blockedBy(), 'minute');
    t = 61_000;
    assert.equal(budget.take(), true); // the third and last of the day
    assert.equal(budget.take(), false);
    assert.equal(budget.blockedBy(), 'day');
    t = 61_000 + 61_000;
    assert.equal(budget.take(), false, 'the refused calls above did not use any allowance, and the day is still full');
    budget.stop();
  });

  it('says nothing is blocking while there is room, and takes nothing when asked', () => {
    const budget = createBudget({ perMinute: 1, perDay: 5, now: () => 0 });
    assert.equal(budget.blockedBy(), null);
    assert.equal(budget.blockedBy(), null); // looking does not spend
    assert.equal(budget.take(), true);
    assert.equal(budget.blockedBy(), 'minute');
    budget.stop();
  });

  it('a limit of 0 blocks everything, with the day as the reason', () => {
    const budget = createBudget({ perMinute: 10, perDay: 0, now: () => 0 });
    assert.equal(budget.take(), false);
    assert.equal(budget.blockedBy(), 'day');
    budget.stop();
  });

  it('is back to full a day later', () => {
    let t = 0;
    const budget = createBudget({ perMinute: 100, perDay: 2, now: () => t });
    budget.take();
    budget.take();
    assert.equal(budget.take(), false);
    t = 86_400_001;
    assert.equal(budget.take(), true);
    budget.stop();
  });
});
