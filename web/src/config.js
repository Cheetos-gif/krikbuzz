// Where the backend is. In production both come from the Vercel project settings (VITE_*), because the
// website and the API live on different hosts. Locally they default to the dev server on :3000.
const env = import.meta.env;

export const MATCH_ID = 'demo';

const apiBase = (env.VITE_API_URL ?? (env.DEV ? 'http://localhost:3000' : '')).replace(/\/+$/, '');
export const API_URL = apiBase;

export const WS_URL =
  env.VITE_WS_URL ??
  (apiBase
    ? `${apiBase.replace(/^http/, 'ws')}/ws`
    : `${globalThis.location?.protocol === 'https:' ? 'wss' : 'ws'}://${globalThis.location?.host}/ws`);
