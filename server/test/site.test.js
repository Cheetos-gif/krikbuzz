import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import request from 'supertest';
import WebSocket from 'ws';
import { createApp } from '../src/app.js';
import { createHub } from '../src/hub.js';
import { resetDb, testConfig, testPool } from './helpers.js';

// A tiny stand-in for the client's build folder.
function makeSite() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-site-'));
  fs.mkdirSync(path.join(dir, 'assets'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><html><body><div id="root"></div><script type="module" src="/assets/app-1a2b3c.js"></script></body></html>');
  fs.writeFileSync(path.join(dir, 'assets', 'app-1a2b3c.js'), 'console.log("app");');
  fs.writeFileSync(path.join(dir, 'config.js'), 'window.__KRIKBUZZ__ = {};');
  fs.writeFileSync(path.join(dir, 'sw.js'), '// service worker');
  fs.writeFileSync(path.join(dir, 'manifest.webmanifest'), '{"name":"Krikbuzz Live"}');
  return dir;
}

describe('one link for the website, /api and /ws', () => {
  let pool;
  let siteDir;
  let server;
  let base;
  let hub;

  before(async () => {
    pool = await testPool();
    await resetDb(pool);
    siteDir = makeSite();
    // The real thing: one HTTP server that carries the app AND the WebSocket hub, like src/index.js.
    server = http.createServer(createApp({ pool, config: testConfig({ webDir: siteDir }) }));
    hub = createHub({ pool, server });
    await new Promise((resolve) => server.listen(0, resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(async () => {
    hub.close();
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
    fs.rmSync(siteDir, { recursive: true, force: true });
  });

  it('GET / returns the website, not JSON', async () => {
    const res = await request(base).get('/').expect(200);
    assert.match(res.headers['content-type'], /text\/html/);
    assert.match(res.text, /<div id="root">/);
  });

  it('GET /api/health still returns exactly {"status":"ok"}', async () => {
    const res = await request(base).get('/api/health').expect(200);
    assert.deepEqual(res.body, { status: 'ok' });
    const details = await request(base).get('/api/health/details').expect(200);
    assert.equal(details.body.status, 'ok');
  });

  it('an unknown /api path is a JSON 404, never the website', async () => {
    for (const p of ['/api/nope', '/api/matches/demo/nope', '/api']) {
      const res = await request(base).get(p).expect(404);
      assert.match(res.headers['content-type'], /json/, p);
      assert.deepEqual(res.body, { error: 'not found' }, p);
    }
  });

  it('page routes fall back to the website, so reloading on a deep link still opens the app', async () => {
    for (const p of ['/predict', '/chat/room/7', '/account']) {
      const res = await request(base).get(p).expect(200);
      assert.match(res.headers['content-type'], /text\/html/, p);
      assert.match(res.text, /<div id="root">/, p);
    }
  });

  it('serves the built files, with long caching only for the hashed ones', async () => {
    const js = await request(base).get('/assets/app-1a2b3c.js').expect(200);
    assert.match(js.headers['content-type'], /javascript/);
    assert.match(js.headers['cache-control'], /immutable/);
    assert.match(js.headers['cache-control'], /max-age=31536000/);
    // The page, the runtime config and the service worker must never be cached long: a new release has to be seen.
    for (const p of ['/', '/config.js', '/sw.js', '/manifest.webmanifest']) {
      const res = await request(base).get(p).expect(200);
      assert.match(res.headers['cache-control'], /no-cache/, p);
    }
  });

  it('a missing file with an extension is a plain 404, not the website (a broken script must not look like HTML)', async () => {
    const res = await request(base).get('/assets/missing-9z.js').expect(404);
    assert.doesNotMatch(res.text, /<div id="root">/);
  });

  it('does not hand out files outside the site folder', async () => {
    for (const p of ['/%2e%2e/%2e%2e/package.json', '/..%2f..%2fpackage.json', '/assets/..%2f..%2f..%2fpackage.json']) {
      const res = await request(base).get(p);
      assert.notEqual(res.status, 200, p);
      assert.doesNotMatch(res.text, /"name":\s*"krikbuzz/i, p);
    }
  });

  it('a plain GET of /ws is not the website', async () => {
    const res = await request(base).get('/ws');
    assert.notEqual(res.headers['content-type']?.includes('text/html') && res.text.includes('id="root"'), true);
    assert.equal(res.status, 404);
  });

  it('/ws?matchId=demo&since=0 connects on the same link', async () => {
    const opened = await new Promise((resolve) => {
      const ws = new WebSocket(`${base.replace('http', 'ws')}/ws?matchId=demo&since=0`);
      const timer = setTimeout(() => resolve('timeout'), 4000);
      ws.once('open', () => {
        clearTimeout(timer);
        ws.close();
        resolve('open');
      });
      ws.once('error', (e) => resolve(`error: ${e.message}`));
    });
    assert.equal(opened, 'open');
  });

  it('lets the browser reach its own origin over WebSocket: the policy allows ws and wss to itself', async () => {
    const res = await request(base).get('/').expect(200);
    const csp = res.headers['content-security-policy'];
    assert.match(csp, /connect-src[^;]*'self'/);
    assert.match(csp, /connect-src[^;]*wss:/);
    assert.doesNotMatch(csp, /upgrade-insecure-requests/); // it would break the site over plain http on a laptop
  });
});

describe('without a site folder the server behaves exactly as before', () => {
  let pool;
  before(async () => {
    pool = await testPool();
  });
  after(() => pool.end());

  it('GET / is the small JSON status and a page route is a 404', async () => {
    const app = createApp({ pool, config: testConfig({ webDir: '' }) });
    const root = await request(app).get('/').expect(200);
    assert.deepEqual(root.body, { name: 'krikbuzz', status: 'ok' });
    await request(app).get('/predict').expect(404);
    await request(app).get('/api/health').expect(200);
  });

  it('a folder with no index.html counts as "no site" instead of serving errors', async () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'krikbuzz-empty-'));
    try {
      const warnings = [];
      const app = createApp({ pool, config: testConfig({ webDir: empty }), log: { warn: (m) => warnings.push(m), log() {}, error() {} } });
      const root = await request(app).get('/').expect(200);
      assert.deepEqual(root.body, { name: 'krikbuzz', status: 'ok' });
      assert.ok(warnings.some((w) => /WEB_DIR/.test(w)), 'it should say why no site is being served');
    } finally {
      fs.rmSync(empty, { recursive: true, force: true });
    }
  });
});
