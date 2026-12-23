import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import request from 'supertest';
import WebSocket from 'ws';
import { createApp } from '../src/app.js';
import { createHub } from '../src/hub.js';
import { clientIp, originMatcher } from '../src/net.js';
import { resetDb, testConfig, testPool } from './helpers.js';

describe('clientIp', () => {
  const req = (xff, remote = '172.18.0.5') => ({ socket: { remoteAddress: remote }, headers: xff ? { 'x-forwarded-for': xff } : {} });

  it('uses the socket address when no proxy is in front', () => {
    assert.equal(clientIp(req('1.2.3.4'), 0), '172.18.0.5'); // a header with no proxy is just a client's claim
  });

  it('uses the address the proxy appended, counted from the end', () => {
    assert.equal(clientIp(req('203.0.113.9'), 1), '203.0.113.9');
  });

  it('ignores addresses a client wrote into X-Forwarded-For itself', () => {
    // The client sent "6.6.6.6"; Caddy appended the address it really saw.
    assert.equal(clientIp(req('6.6.6.6, 203.0.113.9'), 1), '203.0.113.9');
  });

  it('falls back to the socket address if the header is missing', () => {
    assert.equal(clientIp(req(null), 1), '172.18.0.5');
  });
});

describe('originMatcher', () => {
  const allowed = originMatcher(['https://krikbuzz.vercel.app', 'https://*.vercel.app', 'http://localhost:5173']);

  it('accepts exact origins and one-label wildcard subdomains (Vercel previews)', () => {
    assert.equal(allowed('https://krikbuzz.vercel.app'), true);
    assert.equal(allowed('https://krikbuzz-git-main-chitrita.vercel.app'), true);
    assert.equal(allowed('http://localhost:5173'), true);
  });

  it('rejects look-alikes', () => {
    assert.equal(allowed('https://evil.com'), false);
    assert.equal(allowed('https://evil.com/.vercel.app'), false);
    assert.equal(allowed('https://a.b.vercel.app'), false);
    assert.equal(allowed('http://krikbuzz.vercel.app'), false); // wrong scheme
    assert.equal(allowed('https://vercel.app.evil.com'), false);
    assert.equal(allowed('http://localhost:5174'), false);
  });
});

describe('CORS and the root route', () => {
  let pool;
  let app;
  before(async () => {
    pool = await testPool();
    app = createApp({ pool, config: testConfig({ corsOrigins: ['https://krikbuzz.vercel.app', 'https://*.vercel.app'] }) });
  });
  after(() => pool.end());

  it('lets the Vercel site call the API, including the preflight a JSON POST triggers', async () => {
    const pre = await request(app)
      .options('/api/auth/login')
      .set('Origin', 'https://krikbuzz.vercel.app')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type,authorization');
    assert.equal(pre.status, 204);
    assert.equal(pre.headers['access-control-allow-origin'], 'https://krikbuzz.vercel.app');
    assert.match(pre.headers['access-control-allow-headers'], /authorization/i);
    const res = await request(app).get('/api/health').set('Origin', 'https://krikbuzz-git-x.vercel.app');
    assert.equal(res.headers['access-control-allow-origin'], 'https://krikbuzz-git-x.vercel.app');
  });

  it('does not grant CORS to other sites, but still answers non-browser callers with no Origin', async () => {
    const stranger = await request(app).get('/api/health').set('Origin', 'https://evil.example');
    assert.equal(stranger.status, 200);
    assert.equal(stranger.headers['access-control-allow-origin'], undefined); // the browser will block the read
    const script = await request(app).get('/api/health'); // a judge's script sends no Origin
    assert.deepEqual(script.body, { status: 'ok' });
  });

  it('answers a bare / so a host probe sees a healthy service', async () => {
    const res = await request(app).get('/').expect(200);
    assert.deepEqual(res.body, { name: 'krikbuzz', status: 'ok' });
  });
});

describe('WebSocket cap behind a proxy', () => {
  let pool;
  const open = [];
  before(async () => {
    pool = await testPool();
  });
  after(() => pool.end());
  beforeEach(async () => {
    for (const ws of open.splice(0)) ws.terminate();
    await resetDb(pool);
  });

  async function withHub(opts, fn) {
    const server = http.createServer();
    const hub = createHub({ pool, server, ...opts });
    await new Promise((r) => server.listen(0, r));
    try {
      await fn(`ws://127.0.0.1:${server.address().port}/ws?matchId=demo`);
    } finally {
      hub.close();
      await new Promise((r) => server.close(r));
    }
  }
  const connect = (url, headers = {}) =>
    new Promise((resolve) => {
      const ws = new WebSocket(url, { headers });
      open.push(ws);
      ws.once('open', () => resolve('open'));
      ws.once('error', (e) => resolve(/429/.test(e.message) ? 'refused' : e.message));
    });

  it('counts fans by their real address, so different fans behind one proxy do not lock each other out', async () => {
    await withHub({ maxPerIp: 2, trustProxy: 1 }, async (url) => {
      // Every socket comes from 127.0.0.1 (the "proxy"); the real fans differ by X-Forwarded-For.
      const results = [];
      for (const ip of ['10.0.0.1', '10.0.0.2', '10.0.0.3', '10.0.0.4']) results.push(await connect(url, { 'x-forwarded-for': ip }));
      assert.deepEqual(results, ['open', 'open', 'open', 'open']);
    });
  });

  it('still caps one real address, and a client cannot dodge the cap by writing its own X-Forwarded-For', async () => {
    await withHub({ maxPerIp: 2, trustProxy: 1 }, async (url) => {
      // A real proxy would append the true address; here the test plays the proxy for one fan.
      const results = [];
      for (let i = 0; i < 3; i++) results.push(await connect(url, { 'x-forwarded-for': `6.6.6.${i}, 10.0.0.9` }));
      assert.deepEqual(results, ['open', 'open', 'refused']); // the spoofed left-hand part never counts
    });
  });

  it('holds the cap even when many sockets arrive at the same instant', async () => {
    // The check happens when the upgrade arrives. If the count were taken later (after the database
    // lookup) a burst would all pass the check first and the cap would be exceeded.
    await withHub({ maxPerIp: 5, trustProxy: 0 }, async (url) => {
      const results = await Promise.all(Array.from({ length: 30 }, () => connect(url)));
      assert.equal(results.filter((r) => r === 'open').length, 5);
      assert.equal(results.filter((r) => r === 'refused').length, 25);
    });
  });

  it('gives the slot back when a socket closes, however it ends', async () => {
    await withHub({ maxPerIp: 2, trustProxy: 0 }, async (url) => {
      const first = await Promise.all([connect(url), connect(url)]);
      assert.deepEqual(first, ['open', 'open']);
      assert.equal(await connect(url), 'refused');
      for (const ws of open.splice(0)) ws.terminate(); // an abrupt end, with no closing handshake
      await new Promise((r) => setTimeout(r, 200));
      assert.equal(await connect(url), 'open');
    });
  });

  it('without a proxy, the header is ignored and the socket address is what counts', async () => {
    await withHub({ maxPerIp: 2, trustProxy: 0 }, async (url) => {
      const results = [];
      for (let i = 0; i < 3; i++) results.push(await connect(url, { 'x-forwarded-for': `10.0.0.${i}` }));
      assert.deepEqual(results, ['open', 'open', 'refused']);
    });
  });
});

describe('clientIp with CLIENT_IP_HEADER', () => {
  const req = (headers = {}, remote = 'socket-address') => ({ socket: { remoteAddress: remote }, headers });

  it('takes the address from the configured header, ahead of the socket address and X-Forwarded-For', () => {
    const r = req({ 'x-client-ip': 'client-a', 'x-forwarded-for': 'self-claimed, seen-by-proxy' });
    assert.equal(clientIp(r, 0, 'x-client-ip'), 'client-a');
    assert.equal(clientIp(r, 1, 'x-client-ip'), 'client-a');
  });

  it('uses the FIRST comma-separated value, trimmed', () => {
    assert.equal(clientIp(req({ 'x-real-client': '  client-a , hop-1, hop-2' }), 0, 'x-real-client'), 'client-a');
  });

  it('falls back to the TRUST_PROXY rule when the header is missing', () => {
    assert.equal(clientIp(req({}), 0, 'x-client-ip'), 'socket-address');
    assert.equal(clientIp(req({ 'x-forwarded-for': 'self-claimed, seen-by-proxy' }), 1, 'x-client-ip'), 'seen-by-proxy');
  });

  it('falls back when the header is present but empty, blank, or starts with an empty value', () => {
    for (const value of ['', '   ', ' , client-a']) {
      assert.equal(clientIp(req({ 'x-client-ip': value }), 0, 'x-client-ip'), 'socket-address', JSON.stringify(value));
    }
  });

  it('behaves exactly as before when no header name is configured, even if a client sends such a header', () => {
    const r = req({ 'x-client-ip': 'client-a', 'x-forwarded-for': 'self-claimed, seen-by-proxy' });
    assert.equal(clientIp(r, 0, ''), 'socket-address');
    assert.equal(clientIp(r, 1, ''), 'seen-by-proxy');
    assert.equal(clientIp(r, 1), 'seen-by-proxy');
  });
});

describe('CLIENT_IP_HEADER on HTTP requests (req.ip)', () => {
  let pool;
  before(async () => {
    pool = await testPool();
  });
  after(() => pool.end());

  // A login with no such user still counts against the per-address limit, so it works as a probe of which
  // bucket a request landed in. Limit 2 per minute: the third request from one bucket gets 429.
  const login = (app, headers = {}) => {
    const r = request(app).post('/api/auth/login').send({ email: 'nobody@example.com', password: 'wrong-password' });
    for (const [k, v] of Object.entries(headers)) r.set(k, v);
    return r.then((res) => res.status);
  };
  const appWith = (overrides) => createApp({ pool, config: testConfig({ authRateMax: 2, ...overrides }) });

  it('puts clients with different header values in different rate-limit buckets, and the same value in one', async () => {
    const app = appWith({ clientIpHeader: 'x-client-ip' });
    const a = { 'x-client-ip': 'client-1' };
    const b = { 'x-client-ip': 'client-2' };
    assert.deepEqual([await login(app, a), await login(app, a), await login(app, a)], [401, 401, 429]);
    assert.equal(await login(app, b), 401); // a different address still has its own allowance
  });

  it('falls back to the TRUST_PROXY address when the header is absent', async () => {
    const app = appWith({ clientIpHeader: 'x-client-ip', trustProxy: 1 });
    const fromX = { 'x-forwarded-for': 'forwarded-0' };
    const fromY = { 'x-forwarded-for': 'forwarded-1' };
    assert.deepEqual([await login(app, fromX), await login(app, fromX), await login(app, fromX)], [401, 401, 429]);
    assert.equal(await login(app, fromY), 401);
  });

  it('with no header configured, ignores the header entirely: one socket address is one bucket', async () => {
    const app = appWith({ clientIpHeader: '' });
    const results = [];
    for (const ip of ['client-1', 'client-2', 'client-3']) results.push(await login(app, { 'x-client-ip': ip }));
    assert.deepEqual(results, [401, 401, 429]); // a client writing its own header gains nothing
  });

  it('with no header configured, still follows TRUST_PROXY exactly as before', async () => {
    const app = appWith({ clientIpHeader: '', trustProxy: 1 });
    const results = [];
    for (const ip of ['forwarded-0', 'forwarded-1', 'forwarded-2']) results.push(await login(app, { 'x-forwarded-for': ip }));
    assert.deepEqual(results, [401, 401, 401]);
  });

  it('gives the anonymous Ask limiter the same address (req.ip is shared by every limiter)', async () => {
    const seen = [];
    const app = createApp({
      pool,
      config: testConfig({ clientIpHeader: 'x-client-ip' }),
      askLimiter: { hit: (key) => (seen.push(key), { allowed: true, retryAfterMs: 0 }) },
      asker: { ask: async () => ({ answer: 'x', source: 'direct' }) },
    });
    await request(app).post('/api/matches/demo/ask').set('x-client-ip', 'client-9, hop-1').send({ question: 'score?' });
    assert.deepEqual(seen, ['ipclient-9']);
  });
});

describe('CLIENT_IP_HEADER on the WebSocket cap', () => {
  let pool;
  const open = [];
  before(async () => {
    pool = await testPool();
  });
  after(() => pool.end());
  beforeEach(async () => {
    for (const ws of open.splice(0)) ws.terminate();
    await resetDb(pool);
  });

  async function withHub(opts, fn) {
    const server = http.createServer();
    const hub = createHub({ pool, server, ...opts });
    await new Promise((r) => server.listen(0, r));
    try {
      await fn(`ws://127.0.0.1:${server.address().port}/ws?matchId=demo`);
    } finally {
      hub.close();
      await new Promise((r) => server.close(r));
    }
  }
  const connect = (url, headers = {}) =>
    new Promise((resolve) => {
      const ws = new WebSocket(url, { headers });
      open.push(ws);
      ws.once('open', () => resolve('open'));
      ws.once('error', (e) => resolve(/429/.test(e.message) ? 'refused' : e.message));
    });

  it('counts fans by the header value, so fans behind one proxy do not lock each other out', async () => {
    await withHub({ maxPerIp: 2, clientIpHeader: 'x-client-ip' }, async (url) => {
      const results = [];
      for (const ip of ['client-1', 'client-2', 'client-3', 'client-4']) results.push(await connect(url, { 'x-client-ip': ip }));
      assert.deepEqual(results, ['open', 'open', 'open', 'open']);
    });
  });

  it('still caps one header value', async () => {
    await withHub({ maxPerIp: 2, clientIpHeader: 'x-client-ip' }, async (url) => {
      const results = [];
      for (let i = 0; i < 3; i++) results.push(await connect(url, { 'x-client-ip': 'client-1' }));
      assert.deepEqual(results, ['open', 'open', 'refused']);
    });
  });

  it('falls back to the socket address when the header is absent', async () => {
    await withHub({ maxPerIp: 2, clientIpHeader: 'x-client-ip' }, async (url) => {
      const results = [];
      for (let i = 0; i < 3; i++) results.push(await connect(url)); // every socket comes from the test machine itself
      assert.deepEqual(results, ['open', 'open', 'refused']);
    });
  });

  it('is unchanged when no header is configured: a client-written header changes nothing', async () => {
    await withHub({ maxPerIp: 2, clientIpHeader: '' }, async (url) => {
      const results = [];
      for (let i = 0; i < 3; i++) results.push(await connect(url, { 'x-client-ip': `client-${i}` }));
      assert.deepEqual(results, ['open', 'open', 'refused']);
    });
  });
});
