import { describe, expect, it } from 'vitest';
import { badgeFor, isStale } from '../lib/connection.js';

describe('the connection badge', () => {
  it('says Live only when the socket is open', () => {
    expect(badgeFor('live', true)).toEqual({ tone: 'live', label: 'Live' });
  });

  it('says Connecting, not Reconnecting, until the app has been live once', () => {
    // The store sets "reconnecting" right after the first load, while the socket is still opening.
    expect(badgeFor('loading', false).label).toBe('Connecting');
    expect(badgeFor('reconnecting', false).label).toBe('Connecting');
    expect(badgeFor('reconnecting', true).label).toBe('Reconnecting');
  });

  it('keeps the amber tone for both waiting words, and never looks live', () => {
    expect(badgeFor('reconnecting', true).tone).toBe('wait');
    expect(badgeFor('loading', false).tone).toBe('wait');
    for (const status of ['reconnecting', 'offline', 'error', 'loading']) expect(badgeFor(status, true).tone).not.toBe('live');
  });

  it('is plain about being offline or unable to connect', () => {
    expect(badgeFor('offline', true)).toEqual({ tone: 'off', label: 'Offline' });
    expect(badgeFor('error', false)).toEqual({ tone: 'off', label: 'Cannot connect' });
  });

  it('treats a status it does not know as a connection problem, never as live', () => {
    expect(badgeFor('something-new', true).tone).toBe('off');
  });
});

describe('isStale: does the score on screen risk being out of date?', () => {
  it('is fresh while live, and while loading', () => {
    expect(isStale('live', true)).toBe(false);
    expect(isStale('loading', false)).toBe(false);
  });
  it('is fresh during the very first connect, because that data was fetched a moment ago', () => {
    expect(isStale('reconnecting', false)).toBe(false);
  });
  it('is stale when the connection drops after being live', () => {
    expect(isStale('reconnecting', true)).toBe(true);
  });
  it('is stale offline, on an error, and for any status it does not know', () => {
    expect(isStale('offline', true)).toBe(true);
    expect(isStale('offline', false)).toBe(true); // the first screen is the saved copy
    expect(isStale('error', false)).toBe(true);
    expect(isStale('something-new', true)).toBe(true);
  });
});
