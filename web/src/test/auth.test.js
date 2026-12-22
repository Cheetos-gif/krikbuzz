import { beforeEach, describe, expect, it } from 'vitest';
import { api, setUnauthorizedHandler } from '../lib/api.js';
import { createAuthStore, tokenExpired } from '../lib/auth.js';

// A JWT whose payload says it expires at `expSeconds` (the signature is irrelevant on the client).
const jwt = (expSeconds) => `h.${btoa(JSON.stringify({ sub: 1, exp: expSeconds })).replace(/=+$/, '')}.s`;
const memory = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
};
const now = () => Math.floor(Date.now() / 1000);
const reply = (status, body = {}) => async () => ({ ok: status < 400, status, json: async () => body });

describe('reading a token expiry', () => {
  it('knows a token is expired, expiring within seconds, or still good', () => {
    expect(tokenExpired(jwt(now() - 60))).toBe(true);
    expect(tokenExpired(jwt(now() + 2))).toBe(true); // too close to bother using
    expect(tokenExpired(jwt(now() + 3600))).toBe(false);
  });
  it('leaves a token it cannot read for the server to judge', () => {
    expect(tokenExpired('not-a-jwt')).toBe(false);
    expect(tokenExpired('a.b.c')).toBe(false);
  });
});

describe('a saved session', () => {
  const user = { id: 1, name: 'Asha Rao', email: 'a@b.co', role: 'fan' };

  it('is restored after a reload while the token is good', () => {
    const storage = memory();
    storage.setItem('krikbuzz.session', JSON.stringify({ token: jwt(now() + 3600), user }));
    expect(createAuthStore({ storage }).getSnapshot()).toMatchObject({ user, expired: false });
  });

  it('is dropped, with an explanation, if the token ran out while the tab was closed', () => {
    const storage = memory();
    storage.setItem('krikbuzz.session', JSON.stringify({ token: jwt(now() - 10), user }));
    const store = createAuthStore({ storage });
    expect(store.getSnapshot()).toEqual({ token: null, user: null, expired: true });
    expect(storage.getItem('krikbuzz.session')).toBeNull(); // and not kept for next time
  });

  it('survives corrupt storage', () => {
    const storage = memory();
    storage.setItem('krikbuzz.session', '{nope');
    expect(createAuthStore({ storage }).getSnapshot().user).toBeNull();
  });
});

describe('a 401 while signed in', () => {
  let store;
  beforeEach(() => {
    store = createAuthStore({ storage: memory(), fetchImpl: reply(200, { token: 'tok-new', user: { id: 2, name: 'B' } }) });
    setUnauthorizedHandler((token) => store.expire(token));
  });

  it('signs the fan out and says the session expired', async () => {
    await store.login('b@c.co', 'pass');
    await expect(api('/x', { token: 'tok-new', fetchImpl: reply(401, { error: 'invalid or expired token' }) })).rejects.toMatchObject({ status: 401 });
    expect(store.getSnapshot()).toEqual({ token: null, user: null, expired: true });
  });

  it('does not treat a wrong password as an expired session, because login sends no token', async () => {
    await expect(api('/api/auth/login', { method: 'POST', body: {}, fetchImpl: reply(401, { error: 'invalid email or password' }) })).rejects.toMatchObject({ status: 401 });
    expect(store.getSnapshot().expired).toBe(false);
  });

  it('ignores a late 401 for an OLD token, so it cannot log out a fresh sign-in', async () => {
    await store.login('b@c.co', 'pass'); // current token is tok-new
    await api('/x', { token: 'tok-old', fetchImpl: reply(401) }).catch(() => {});
    expect(store.getSnapshot().token).toBe('tok-new');
  });

  it('clears the notice when the fan signs in again', async () => {
    await store.login('b@c.co', 'pass');
    store.expire('tok-new');
    expect(store.getSnapshot().expired).toBe(true);
    await store.login('b@c.co', 'pass');
    expect(store.getSnapshot()).toMatchObject({ expired: false, token: 'tok-new' });
  });
});
