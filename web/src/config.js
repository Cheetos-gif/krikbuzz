// Where the backend is. Three places can say, and the first one that is set wins:
//   1. window.__KRIKBUZZ__ from /config.js: written at container start-up (API_URL, WS_URL), so one image
//      serves every environment.
//   2. VITE_API_URL / VITE_WS_URL: baked in at build time (Vercel, local builds).
//   3. In development, the dev server on :3000; otherwise the same host as the page.
const env = import.meta.env;
const runtime = globalThis.window?.__KRIKBUZZ__ ?? {};

export const MATCH_ID = 'demo';

// Addresses are pasted into dashboards by hand, and a stray space or line break comes along. Left in, a trailing
// space becomes "%20" in every request ("https://host%20/api/...") and the whole app shows "Cannot connect".
// An address that is only spaces counts as not set.
const clean = (value) => (typeof value === 'string' ? value.trim() : '');

const apiBase = (clean(runtime.apiUrl) || clean(env.VITE_API_URL) || (env.DEV ? 'http://localhost:3000' : '')).replace(/\/+$/, '');
export const API_URL = apiBase;

export const WS_URL =
  clean(runtime.wsUrl) ||
  clean(env.VITE_WS_URL) ||
  (apiBase
    ? `${apiBase.replace(/^http/, 'ws')}/ws`
    : `${globalThis.location?.protocol === 'https:' ? 'wss' : 'ws'}://${globalThis.location?.host}/ws`);
