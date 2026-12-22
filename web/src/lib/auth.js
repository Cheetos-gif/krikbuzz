import { api } from './api.js';

const KEY = 'krikbuzz.session';

function load() {
  try {
    const saved = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? 'null');
    return saved?.token && saved?.user ? saved : { token: null, user: null };
  } catch {
    return { token: null, user: null };
  }
}

// The signed-in fan, kept in localStorage so a refresh does not sign them out. A tiny external store,
// read by components through useSyncExternalStore.
export function createAuthStore({ fetchImpl, storage = globalThis.localStorage } = {}) {
  let state = load();
  const listeners = new Set();
  const set = (next) => {
    state = next;
    try {
      next.token ? storage?.setItem(KEY, JSON.stringify(next)) : storage?.removeItem(KEY);
    } catch {
      /* storage can be blocked (private mode); the session then lasts until reload */
    }
    listeners.forEach((l) => l());
  };

  async function submit(path, body) {
    const { token, user } = await api(path, { method: 'POST', body, fetchImpl });
    set({ token, user });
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
    logout: () => set({ token: null, user: null }),
  };
}

export const auth = createAuthStore();
