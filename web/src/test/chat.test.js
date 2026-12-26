import { describe, expect, it } from 'vitest';
import { nearBottom, showCounter, unseenCount, unseenText } from '../lib/chat.js';

describe('chat rules', () => {
  it('counts a reader as at the bottom within 40px', () => {
    expect(nearBottom({ scrollHeight: 1000, scrollTop: 500, clientHeight: 500 })).toBe(true);
    expect(nearBottom({ scrollHeight: 1000, scrollTop: 461, clientHeight: 500 })).toBe(true);
    expect(nearBottom({ scrollHeight: 1000, scrollTop: 460, clientHeight: 500 })).toBe(false);
    expect(nearBottom({ scrollHeight: 300, scrollTop: 0, clientHeight: 500 })).toBe(true); // a short list is always "at the bottom"
  });

  it('counts only messages newer than the last one seen', () => {
    const msgs = [{ id: 4 }, { id: 5 }, { id: 9 }, { id: 12 }];
    expect(unseenCount(msgs, 5)).toBe(2);
    expect(unseenCount(msgs, 12)).toBe(0);
    expect(unseenCount([], 0)).toBe(0);
    expect(unseenText(1)).toBe('1 new message');
    expect(unseenText(3)).toBe('3 new messages');
  });

  it('shows the character counter only from 240 characters', () => {
    expect(showCounter(239)).toBe(false);
    expect(showCounter(240)).toBe(true);
    expect(showCounter(280)).toBe(true);
  });
});
