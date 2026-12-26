import { describe, expect, it } from 'vitest';
import { momentFor, momentText } from '../lib/moment.js';

const b = (seq, extra = {}) => ({ seq, batRuns: 1, wicket: false, bowler: 'Harsh Balaji', batter: 'Rohan Iyer', ...extra });

describe('when the score card is taken over', () => {
  it('shows OUT for a wicket and SIX for a six, when one new ball follows the one on screen', () => {
    expect(momentFor(b(10), b(11, { wicket: true }))).toEqual({ kind: 'out', seq: 11 });
    expect(momentFor(b(10), b(11, { batRuns: 6 }))).toEqual({ kind: 'six', seq: 11 });
  });

  it('shows nothing for an ordinary ball, a four, or a wide', () => {
    expect(momentFor(b(10), b(11))).toBeNull();
    expect(momentFor(b(10), b(11, { batRuns: 4 }))).toBeNull();
    expect(momentFor(b(10), b(11, { batRuns: 0, extraType: 'wide' }))).toBeNull();
  });

  it('shows nothing for the balls loaded at the start, because nothing was on screen before', () => {
    expect(momentFor(null, b(80, { wicket: true }))).toBeNull();
    expect(momentFor(undefined, b(80, { batRuns: 6 }))).toBeNull();
  });

  it('shows nothing for a replay: several balls at once, or a jump in the numbers', () => {
    expect(momentFor(b(10), b(13, { wicket: true }))).toBeNull(); // 11 and 12 were missed and are replayed
    expect(momentFor(b(10), b(10, { wicket: true }))).toBeNull(); // the same ball again (a commentary update)
  });

  it('shows nothing while the connection is down or the page is hidden', () => {
    expect(momentFor(b(10), b(11, { wicket: true }), { stale: true })).toBeNull();
    expect(momentFor(b(10), b(11, { batRuns: 6 }), { visible: false })).toBeNull();
  });

  it('writes the bottom line from the commentary, or from the ball itself until the commentary arrives', () => {
    expect(momentText(b(1, { batRuns: 6, commentary: 'Massive hit. 9/0.' }))).toBe('Massive hit. 9/0.');
    expect(momentText(b(1, { batRuns: 6 }))).toBe('Six off Harsh Balaji, hit by Rohan Iyer.');
    expect(momentText(b(1, { wicket: true, playerOut: 'Rohan Iyer', wicketKind: 'bowled' }))).toBe('Rohan Iyer: bowled.');
  });
});
