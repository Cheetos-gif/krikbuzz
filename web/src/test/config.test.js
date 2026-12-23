import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// config.js reads window.__KRIKBUZZ__ and import.meta.env when it is first imported, so each test sets
// those up and then imports a fresh copy of the module.
async function load({ runtime, env = {} } = {}) {
  vi.resetModules();
  vi.unstubAllEnvs();
  vi.stubEnv('DEV', false); // production behaviour: no implicit http://localhost:3000
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  if (runtime === undefined) delete window.__KRIKBUZZ__;
  else window.__KRIKBUZZ__ = runtime;
  return import('../config.js');
}

describe('where the backend is', () => {
  beforeEach(() => {
    vi.stubEnv('DEV', false);
  });
  afterEach(() => {
    delete window.__KRIKBUZZ__;
    vi.unstubAllEnvs();
  });

  it('uses the address written into /config.js at container start-up, ahead of anything built in', async () => {
    const c = await load({
      runtime: { apiUrl: 'https://api.runtime.example/', wsUrl: 'wss://api.runtime.example/ws' },
      env: { VITE_API_URL: 'https://api.buildtime.example', VITE_WS_URL: 'wss://api.buildtime.example/ws' },
    });
    expect(c.API_URL).toBe('https://api.runtime.example'); // trailing slash removed
    expect(c.WS_URL).toBe('wss://api.runtime.example/ws');
  });

  it('falls back to the build-time addresses (Vercel) when /config.js is empty', async () => {
    const c = await load({ runtime: {}, env: { VITE_API_URL: 'https://api.vercel-build.example', VITE_WS_URL: 'wss://api.vercel-build.example/ws' } });
    expect(c.API_URL).toBe('https://api.vercel-build.example');
    expect(c.WS_URL).toBe('wss://api.vercel-build.example/ws');
  });

  it('works out the socket address from the API address when only that is given', async () => {
    expect((await load({ runtime: { apiUrl: 'https://api.example' } })).WS_URL).toBe('wss://api.example/ws');
    expect((await load({ runtime: { apiUrl: 'http://localhost:3000' } })).WS_URL).toBe('ws://localhost:3000/ws');
  });

  it('means "the same host as the page" when nothing is set (the one-hostname Caddy setup)', async () => {
    const c = await load({ runtime: { apiUrl: '', wsUrl: '' } });
    expect(c.API_URL).toBe('');
    expect(c.WS_URL).toBe(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  });

  it('copes with a page that has no /config.js at all', async () => {
    const c = await load({ runtime: undefined, env: { VITE_API_URL: 'https://api.example' } });
    expect(c.API_URL).toBe('https://api.example');
  });

  it('ignores spaces and line breaks pasted around an address (a trailing space made every request go to "host%20")', async () => {
    const fromBuild = await load({ runtime: {}, env: { VITE_API_URL: ' https://api.example \n', VITE_WS_URL: '\twss://api.example/ws ' } });
    expect(fromBuild.API_URL).toBe('https://api.example');
    expect(fromBuild.WS_URL).toBe('wss://api.example/ws');
    const fromRuntime = await load({ runtime: { apiUrl: 'https://api.example/ ', wsUrl: ' wss://api.example/ws' } });
    expect(fromRuntime.API_URL).toBe('https://api.example');
    expect(fromRuntime.WS_URL).toBe('wss://api.example/ws');
  });

  it('treats an address that is only spaces as not set', async () => {
    const c = await load({ runtime: {}, env: { VITE_API_URL: '   ', VITE_WS_URL: ' ' } });
    expect(c.API_URL).toBe('');
    expect(c.WS_URL).toBe(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  });
});
