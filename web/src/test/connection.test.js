import { describe, expect, it } from 'vitest';
import { badgeFor } from '../lib/connection.js';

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
