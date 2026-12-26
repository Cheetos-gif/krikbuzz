import { describe, expect, it } from 'vitest';
import { holdFeed, waitingText } from '../lib/hold.js';

const balls = (n) => Array.from({ length: n }, (_, i) => ({ seq: i + 1 }));

describe('holding the feed while someone reads', () => {
  it('shows the live balls and holds nothing when the fan is not reading', () => {
    const all = balls(5);
    expect(holdFeed(null, all, false)).toEqual({ held: null, shown: all, waiting: 0 });
  });

  it('freezes the list at the moment reading begins, then counts what arrives', () => {
    const atStart = balls(5);
    const first = holdFeed(null, atStart, true);
    expect(first.shown).toBe(atStart);
    expect(first.waiting).toBe(0);
    const later = holdFeed(first.held, balls(8), true);
    expect(later.shown).toBe(atStart); // the very same list: nothing under the fan's thumb moves
    expect(later.waiting).toBe(3);
  });

  it('lets go as soon as the fan stops reading, and shows every ball', () => {
    const held = balls(5);
    const all = balls(9);
    expect(holdFeed(held, all, false)).toEqual({ held: null, shown: all, waiting: 0 });
  });

  it('counts only balls newer than the last one held', () => {
    const held = balls(5);
    expect(holdFeed(held, balls(5), true).waiting).toBe(0);
    expect(holdFeed(held, balls(6), true).waiting).toBe(1);
  });

  it('says "1 new ball" and "3 new balls"', () => {
    expect(waitingText(1)).toBe('1 new ball');
    expect(waitingText(3)).toBe('3 new balls');
  });
});
