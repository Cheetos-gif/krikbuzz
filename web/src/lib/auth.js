import { api, setUnauthorizedHandler } from './api.js';

const KEY = 'krikbuzz.session';
const SIGNED_OUT = { token: null, user: null, expired: false };

// Reads the expiry out of a JWT without verifying it (only the server can verify). If it cannot be
// read we say "not expired" and let the server decide.
export function tokenExpired(token, nowMs = Date.now()) {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return typeof payload.exp === 'number' && payload.exp * 1000 <= nowMs + 5_000;
  } catch {
    return false;
  }
}

function load(storage) {
  try {
    const saved = JSON.parse(storage?.getItem(KEY) ?? 'null');
    if (!saved?.token || !saved?.user) return SIGNED_OUT;
    // A token that ran out while the tab was closed: drop it now, and say why, instead of letting the
    // first chat message or prediction fail with a confusing error.
    if (tokenExpired(saved.token)) {
      storage.removeItem(KEY);
      return { ...SIGNED_OUT, expired: true };
    }
    return { token: saved.token, user: saved.user, expired: false };
  } catch {
    return SIGNED_OUT;
  }
}

// The signed-in fan, kept in localStorage so a refresh does not sign them out. A tiny external store,
// read by components through useSyncExternalStore.
export function createAuthStore({ fetchImpl, storage = globalThis.localStorage } = {}) {
  let state = load(storage);
  const listeners = new Set();
  const set = (next) => {
    state = next;
    try {
      next.token ? storage?.setItem(KEY, JSON.stringify({ token: next.token, user: next.user })) : storage?.removeItem(KEY);
    } catch {
      /* storage can be blocked (private mode); the session then lasts until reload */
    }
    listeners.forEach((l) => l());
  };

  async function submit(path, body) {
    const { token, user } = await api(path, { method: 'POST', body, fetchImpl });
    set({ token, user, expired: false });
    return user;
  }

  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    login: (email, password) => submit('/api/auth/login', { email, password }),
    signup: (name, email, password) => submit('/api/auth/signup', { name, email, password }),
    logout: () => set(SIGNED_OUT),
    dismissExpired: () => state.expired && set(SIGNED_OUT),
    // The server said this token is bad. Only sign out if it is still the CURRENT token: a slow request
    // from before a fresh sign-in must not log the new session out.
    expire(token) {
      if (state.token === token) set({ token: null, user: null, expired: true });
    },
  };
}

export const auth = createAuthStore();
setUnauthorizedHandler((token) => auth.expire(token));
