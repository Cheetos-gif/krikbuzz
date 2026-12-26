// The fan's own predictions for the current innings, in ONE place that both the Match tab (quick prediction) and the
// Predict tab read. Before this, Predict kept its own copy, so a pick made on Match would not show on Predict.
// Framework-free like the other stores: React reads it with useSyncExternalStore (see useStore.js).
import { api, matchPath } from './api.js';

export function createPredictions({ request = api, path = matchPath } = {}) {
  let state = { token: null, items: [] };
  const listeners = new Set();
  const set = (patch) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  };
  let controller = null;

  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    // Fetch the fan's picks. Signing out (no token) clears them. A newer call cancels an older one still in flight,
    // so a slow reply can never overwrite a fresher one.
    async load(token) {
      controller?.abort();
      if (!token) {
        set({ token: null, items: [] });
        return;
      }
      if (token !== state.token) set({ token, items: [] }); // a different fan: never show the previous fan's picks
      controller = new AbortController();
      const mine = controller;
      try {
        const data = await request(path('/predictions/me'), { token, signal: mine.signal });
        if (!mine.signal.aborted) set({ items: data.predictions });
      } catch {
        // Keep what we have. The next standings update tries again.
      }
    },

    // Send a pick. Resolves when the server accepted it; rejects with the server's error (409 = too late).
    async submit({ token, innings, over, bucket }) {
      await request(path('/predictions'), { method: 'POST', token, body: { innings, over, bucket } });
      const without = state.items.filter((p) => !(p.innings === innings && p.over === over));
      set({ items: [...without, { innings, over, bucket, points: null }].sort((a, b) => a.over - b.over) });
    },

    has: (innings, over) => state.items.some((p) => p.innings === innings && p.over === over),
    pickFor: (innings, over) => state.items.find((p) => p.innings === innings && p.over === over) ?? null,
  };
}

export const predictions = createPredictions();
