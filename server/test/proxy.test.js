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
