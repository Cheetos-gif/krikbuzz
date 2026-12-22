import { API_URL, MATCH_ID } from '../config.js';

export class ApiError extends Error {
  constructor(status, message, body = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status; // 0 means we never reached the server
    this.body = body;
  }
}

// One place that talks HTTP: adds the base URL and the bearer token, and turns every failure into an
// ApiError with a message a person can read.
export async function api(path, { method = 'GET', body, token, signal, fetchImpl = (...a) => globalThis.fetch(...a), base = API_URL } = {}) {
  let res;
  try {
    res = await fetchImpl(`${base}${path}`, {
      method,
      signal,
      headers: { ...(body && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new ApiError(0, 'Cannot reach the server. Check your connection and try again.');
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* an empty or non-JSON body */
  }
  if (!res.ok) throw new ApiError(res.status, data?.error ?? `Request failed (${res.status})`, data);
  return data;
}

export const matchPath = (suffix = '') => `/api/matches/${MATCH_ID}${suffix}`;
