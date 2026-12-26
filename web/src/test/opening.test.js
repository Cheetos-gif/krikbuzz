import { describe, expect, it } from 'vitest';
import { CLOSE_MS, DRAW_MS, nextCaught, runsSize, shortTeam, shouldOpen, wicketsSize } from '../lib/opening.js';

const ok = { view: 'match', status: 'reconnecting', seen: false, reducedMotion: false, hasBalls: true };

describe('when the opening plays', () => {
  it('plays once per session, on Match, after the first balls have loaded', () => {
    expect(shouldOpen(ok)).toBe(true);
    expect(shouldOpen({ ...ok, status: 'live' })).toBe(true);
    expect(shouldOpen({ ...ok, seen: true })).toBe(false);
  });

  it('is skipped when the page opens on another tab, offline, on an error, or with reduced motion', () => {
    expect(shouldOpen({ ...ok, view: 'predict' })).toBe(false);
    expect(shouldOpen({ ...ok, view: 'account' })).toBe(false);
    expect(shouldOpen({ ...ok, status: 'offline' })).toBe(false);
    expect(shouldOpen({ ...ok, status: 'error' })).toBe(false);
    expect(shouldOpen({ ...ok, reducedMotion: true })).toBe(false);
  });

  it('waits for the first snapshot: no balls yet means nothing real to show', () => {
    expect(shouldOpen({ ...ok, hasBalls: false })).toBe(false);
    expect(shouldOpen({ ...ok, status: 'loading' })).toBe(false);
  });

  it('takes at most 2.5 seconds in all', () => {
    expect(DRAW_MS + CLOSE_MS).toBeLessThanOrEqual(2500);
  });
});

describe('the poster', () => {
  it('shrinks the numerals for three-digit runs and for ten wickets', () => {
    expect(runsSize(99)).toBeGreaterThan(runsSize(100));
    expect(wicketsSize(9)).toBeGreaterThan(wicketsSize(10));
  });

  it('shortens team names to their last word', () => {
    expect(shortTeam('Mumbai Mavericks')).toBe('Mavericks');
    expect(shortTeam('Chargers')).toBe('Chargers');
    expect(shortTeam(undefined)).toBe('');
  });

  it('counts up to exactly the number of balls loaded, never past it', () => {
    let caught = 0;
    let steps = 0;
    while (caught < 80) {
      caught = nextCaught(caught, 80);
      steps += 1;
    }
    expect(caught).toBe(80);
    expect(steps).toBeLessThanOrEqual(26);
    expect(nextCaught(0, 3)).toBe(1);
    expect(nextCaught(3, 3)).toBe(3);
    expect(nextCaught(0, 0)).toBe(0);
  });
});
