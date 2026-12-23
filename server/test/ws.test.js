import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import WebSocket from 'ws';
import { createApp } from '../src/app.js';
import { bus } from '../src/bus.js';
import { createHub } from '../src/hub.js';
import { mulberry32 } from '../src/sim/engine.js';
import { bowlBall } from '../src/sim/runner.js';
import { resetDb, testConfig, testPool } from './helpers.js';

let pool;
let server;
let hub;
let port;
let rng;
const clients = [];

before(async () => {
  pool = await testPool();
  server = http.createServer(createApp({ pool, config: testConfig() }));
  hub = createHub({ pool, server, maxPerIp: 500 });
  await new Promise((resolve) => server.listen(0, resolve));
  port = server.address().port;
});
after(async () => {
  hub.close();
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});
beforeEach(async () => {
  await resetDb(pool);
  rng = mulberry32(42);
});

async function bowl(n = 1) {
  const balls = [];
  for (let i = 0; i < n; i++) balls.push(await bowlBall(pool, 'demo', rng));
  return balls;
}

// Opens a fan connection; collects every message with the time it arrived.
function connect(query) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?${query}`);
  const fan = { ws, messages: [], closed: null };
  clients.push(ws);
  ws.on('message', (data) => fan.messages.push({ ...JSON.parse(data.toString()), receivedAt: Date.now() }));
  ws.on('close', (code) => (fan.closed = code));
  fan.opened = new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  fan.seqs = () => fan.messages.map((m) => m.seq);
  fan.waitFor = async (n, ms = 3000) => {
    const end = Date.now() + ms;
    while (fan.messages.length < n && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
    assert.ok(fan.messages.length >= n, `expected ${n} messages, got ${fan.messages.length}: [${fan.seqs()}]`);
  };
  fan.waitClosed = async (ms = 2000) => {
    const end = Date.now() + ms;
    while (fan.closed === null && Date.now() < end) await new Promise((r) => setTimeout(r, 10));
    return fan.closed;
  };
  return fan;
}
const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  for (const ws of clients.splice(0)) ws.terminate();
});

describe('live fan-out', () => {
  it('a fan connected without `since` gets each new ball as a "ball" message with a rising seq', async () => {
    const fan = connect('matchId=demo');
    await fan.opened;
    await settle();
    await bowl(3);
    await fan.waitFor(3);
    assert.deepEqual(fan.seqs(), [1, 2, 3]);
    assert.ok(fan.messages.every((m) => m.type === 'ball'));
  });

  it('does not replay history when `since` is omitted', async () => {
    await bowl(5);
    const fan = connect('matchId=demo');
    await fan.opened;
    await settle();
    assert.deepEqual(fan.seqs(), []);
    await bowl(1);
    await fan.waitFor(1);
    assert.deepEqual(fan.seqs(), [6]);
  });

  it('50 fans each get every ball within 1 second of it being saved', async () => {
    const fans = Array.from({ length: 50 }, () => connect('matchId=demo&since=0'));
    await Promise.all(fans.map((f) => f.opened));
    await settle(300);
    const worst = [];
    for (let i = 0; i < 5; i++) {
      const [ball] = await bowl(1);
      const savedAt = Date.now();
      await Promise.all(fans.map((f) => f.waitFor(i + 1)));
      worst.push(Math.max(...fans.map((f) => f.messages[i].receivedAt - savedAt)));
    }
    for (const f of fans) assert.deepEqual(f.seqs(), [1, 2, 3, 4, 5]);
    assert.ok(Math.max(...worst) < 1000, `slowest delivery ${Math.max(...worst)} ms`);
  });
});

describe('reconnect replay', () => {
  it('a fan that missed balls gets each one exactly once, in order, before live balls', async () => {
    await bowl(3);
    const first = connect('matchId=demo&since=0');
    await first.waitFor(3);
    assert.deepEqual(first.seqs(), [1, 2, 3]);
    first.ws.close(); // the phone goes into a tunnel
    await first.waitClosed();

    await bowl(5); // balls 4 to 8 are missed

    const again = connect('matchId=demo&since=3'); // the phone remembers last seq = 3
    await again.waitFor(5);
    assert.deepEqual(again.seqs(), [4, 5, 6, 7, 8]);
    await bowl(1);
    await again.waitFor(6);
    assert.deepEqual(again.seqs(), [4, 5, 6, 7, 8, 9]);
  });

  it('nothing is missed or doubled when balls are bowled while the fan is still catching up', async () => {
    await bowl(10);
    // Bowl 40 more balls back to back while 5 fans connect at different moments.
    const bowling = bowl(40);
    const fans = [];
    for (let i = 0; i < 5; i++) {
      fans.push(connect('matchId=demo&since=0'));
      await settle(5);
    }
    await bowling;
    for (const f of fans) await f.waitFor(50);
    await settle();
    for (const f of fans) assert.deepEqual(f.seqs(), range(1, 50));
  });

  it('a fan already up to date receives nothing old', async () => {
    await bowl(4);
    const fan = connect('matchId=demo&since=4');
    await fan.opened;
    await settle();
    assert.deepEqual(fan.seqs(), []);
  });

  it('a `since` ahead of the database is clamped, not stuck', async () => {
    await bowl(2);
    const fan = connect('matchId=demo&since=999');
    await fan.opened;
    await settle();
    await bowl(1);
    await fan.waitFor(1);
    assert.deepEqual(fan.seqs(), [3]);
  });

  it('safety net: if a live announcement is lost, the fan is repaired from Postgres in order', async () => {
    await bowl(2);
    const fan = connect('matchId=demo&since=2');
    await fan.opened;
    await settle();

    // Bowl balls 3, 4 and 5 while nobody is listening to the bus, then announce only ball 5.
    const listeners = bus.listeners('ball');
    bus.removeAllListeners('ball');
    const [, , ball5] = await bowl(3);
    for (const l of listeners) bus.on('ball', l);
    bus.emit('ball', ball5);

    await fan.waitFor(3);
    await settle();
    assert.deepEqual(fan.seqs(), [3, 4, 5]);
    await bowl(1);
    await fan.waitFor(4);
    assert.deepEqual(fan.seqs(), [3, 4, 5, 6]);
  });
});

describe('connection rules', () => {
  it('rejects a bad since, a missing matchId and an unknown match', async () => {
    for (const q of ['matchId=demo&since=abc', 'matchId=demo&since=-1', 'since=1', 'matchId=nope&since=0']) {
      const fan = connect(q);
      await fan.opened;
      assert.equal(await fan.waitClosed(), 1008, q);
    }
  });

  it('forgets a fan when they disconnect', async () => {
    const fan = connect('matchId=demo');
    await fan.opened;
    await settle();
    assert.equal(hub.fanCount('demo'), 1);
    fan.ws.close();
    await fan.waitClosed();
    await settle();
    assert.equal(hub.fanCount('demo'), 0);
  });
});

describe('exactly-once during catch-up', () => {
  it('a ball saved while the catch-up read is pending is sent once, not twice', async () => {
    // A second hub whose database read of balls is slowed down, so a ball can be saved
    // after the fan joined but before the read runs: it is then both in the read AND queued.
    const slowPool = {
      query: async (text, params) => {
        if (/FROM balls/.test(text)) await new Promise((r) => setTimeout(r, 300));
        return pool.query(text, params);
      },
    };
    const slowServer = http.createServer();
    const slowHub = createHub({ pool: slowPool, server: slowServer });
    await new Promise((resolve) => slowServer.listen(0, resolve));
    try {
      await bowl(3);
      const ws = new WebSocket(`ws://127.0.0.1:${slowServer.address().port}/ws?matchId=demo&since=0`);
      const seqs = [];
      ws.on('message', (d) => seqs.push(JSON.parse(d.toString()).seq));
      await new Promise((resolve) => ws.once('open', resolve));
      await settle(100); // the fan has joined; its read is still waiting
      await bowl(1); // ball 4 is announced now and is also in the read that follows
      await settle(600);
      assert.deepEqual(seqs, [1, 2, 3, 4]);
      ws.terminate();
    } finally {
      slowHub.close();
      await new Promise((resolve) => slowServer.close(resolve));
    }
  });
});

describe('non-ball messages', () => {
  it('pushes the new leaderboard to every fan when an over is scored, and chat messages as they arrive', async () => {
    const { rows } = await pool.query(
      "INSERT INTO users (email, password_hash, name) VALUES ('a@x.io', 'x', 'Asha') RETURNING id",
    );
    await pool.query(
      "INSERT INTO predictions (match_id, user_id, cycle, innings, over_no, bucket) VALUES ('demo', $1, 1, 1, 0, '0-5')",
      [rows[0].id],
    );
    const fans = [connect('matchId=demo'), connect('matchId=demo')];
    await Promise.all(fans.map((f) => f.opened));
    await settle();

    await bowl(6); // finishes over 0 (outcomes are random, so only check that scoring was announced)
    for (const f of fans) await f.waitFor(7); // 6 balls + 1 leaderboard
    for (const f of fans) {
      const board = f.messages.find((m) => m.type === 'leaderboard');
      assert.equal(board.leaderboard[0].name, 'Asha');
      assert.ok([0, 3, 10].includes(board.leaderboard[0].points));
      assert.deepEqual(f.messages.filter((m) => m.type === 'ball').map((m) => m.seq), [1, 2, 3, 4, 5, 6]);
    }

    bus.emit('message', { matchId: 'demo', message: { type: 'chat', text: 'hello', name: 'Asha' } });
    for (const f of fans) await f.waitFor(8);
    assert.equal(fans[0].messages.at(-1).text, 'hello');
  });
});

describe('hardening', () => {
  it('treats an empty since as live-only instead of closing the socket', async () => {
    await bowl(3);
    const fan = connect('matchId=demo&since=');
    await fan.opened;
    await settle();
    assert.equal(fan.closed, null, 'the socket must stay open');
    assert.deepEqual(fan.seqs(), []);
    await bowl(1);
    await fan.waitFor(1);
    assert.deepEqual(fan.seqs(), [4]);
  });

  it('closes a socket that tries to send us data', async () => {
    const fan = connect('matchId=demo');
    await fan.opened;
    fan.ws.send('hello?');
    assert.equal(await fan.waitClosed(), 1003);
  });

  it('refuses more than maxPerIp sockets from one address', async () => {
    const smallServer = http.createServer();
    const smallHub = createHub({ pool, server: smallServer, maxPerIp: 2 });
    await new Promise((resolve) => smallServer.listen(0, resolve));
    const url = `ws://127.0.0.1:${smallServer.address().port}/ws?matchId=demo`;
    const sockets = [];
    try {
      for (let i = 0; i < 2; i++) {
        const ws = new WebSocket(url);
        sockets.push(ws);
        await new Promise((resolve, reject) => (ws.once('open', resolve), ws.once('error', reject)));
      }
      const extra = new WebSocket(url);
      sockets.push(extra);
      const err = await new Promise((resolve) => extra.once('error', resolve));
      assert.match(err.message, /429/);
      // A slot frees up when a fan leaves.
      sockets[0].close();
      await new Promise((r) => setTimeout(r, 150));
      const after = new WebSocket(url);
      sockets.push(after);
      await new Promise((resolve, reject) => (after.once('open', resolve), after.once('error', reject)));
    } finally {
      for (const ws of sockets) ws.terminate();
      smallHub.close();
      await new Promise((resolve) => smallServer.close(resolve));
    }
  });

  it('resyncs a fan too far behind to replay instead of sending the whole history', async () => {
    await bowl(30);
    const tiny = http.createServer();
    // A hub that will only replay 5 balls, standing in for the production cap of 2000.
    const tinyHub = createHub({ pool, server: tiny, maxReplay: 5 });
    await new Promise((resolve) => tiny.listen(0, resolve));
    try {
      const ws = new WebSocket(`ws://127.0.0.1:${tiny.address().port}/ws?matchId=demo&since=0`);
      const messages = [];
      ws.on('message', (d) => messages.push(JSON.parse(d.toString())));
      await new Promise((resolve) => ws.once('open', resolve));
      await settle(400);
      const resync = messages.find((m) => m.type === 'resync');
      assert.ok(resync, 'expected a resync message');
      assert.equal(resync.fromSeq, 25);
      assert.deepEqual(messages.filter((m) => m.type === 'ball').map((m) => m.seq), [26, 27, 28, 29, 30]);
      ws.terminate();
    } finally {
      tinyHub.close();
      await new Promise((resolve) => tiny.close(resolve));
    }
  });

  it('drops a fan that stops answering the heartbeat', async () => {
    const quiet = http.createServer();
    const quietHub = createHub({ pool, server: quiet, heartbeatMs: 60 });
    await new Promise((resolve) => quiet.listen(0, resolve));
    try {
      const ws = new WebSocket(`ws://127.0.0.1:${quiet.address().port}/ws?matchId=demo`);
      await new Promise((resolve) => ws.once('open', resolve));
      // Silence the automatic pong, as a phone that lost signal would.
      ws._receiver.removeAllListeners('ping'); // stop the automatic pong, as a phone with no signal would
      const closed = await new Promise((resolve) => {
        ws.once('close', () => resolve(true));
        setTimeout(() => resolve(false), 1500);
      });
      assert.equal(closed, true, 'a silent fan should be dropped');
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(quietHub.fanCount('demo'), 0);
    } finally {
      quietHub.close();
      await new Promise((resolve) => quiet.close(resolve));
    }
  });
});

describe('a crowd joining at once', () => {
  it('delivers a ball saved between the connection opening and the hub finishing its lookup', async () => {
    // A slow "what is the newest ball?" lookup stands in for a busy database. The old hub joined a fan to the
    // broadcast list only AFTER that lookup, so a ball saved while it was slow never reached the fan.
    await bowl(2);
    const slowHeadPool = {
      query: async (text, params) => {
        if (/SELECT last_seq FROM matches/.test(text)) await new Promise((r) => setTimeout(r, 400));
        return pool.query(text, params);
      },
    };
    const slowServer = http.createServer();
    const slowHub = createHub({ pool: slowHeadPool, server: slowServer });
    await new Promise((resolve) => slowServer.listen(0, resolve));
    try {
      const ws = new WebSocket(`ws://127.0.0.1:${slowServer.address().port}/ws?matchId=demo`);
      const seqs = [];
      ws.on('message', (d) => {
        const m = JSON.parse(d.toString());
        if (m.type === 'ball') seqs.push(m.seq);
      });
      await new Promise((resolve) => ws.once('open', resolve));
      const [ball] = await bowl(1); // the fan is open, but the hub is still waiting on its slow lookup
      await settle(900);
      assert.deepEqual(seqs, [ball.seq], 'the fan must get exactly the ball saved after it connected');
      await bowl(1);
      await settle(150);
      assert.equal(seqs.length, 2, 'and carry on live afterwards');
      ws.terminate();
    } finally {
      slowHub.close();
      await new Promise((resolve) => slowServer.close(resolve));
    }
  });

  it('asks the database almost nothing when a crowd joins live: no replay reads, a few shared head lookups', async () => {
    await bowl(3);
    const counts = { head: 0, balls: 0 };
    const countingPool = {
      query: (text, params) => {
        if (/SELECT last_seq FROM matches/.test(text)) counts.head += 1;
        if (/FROM balls/.test(text)) counts.balls += 1;
        return pool.query(text, params);
      },
    };
    const countedServer = http.createServer();
    const countedHub = createHub({ pool: countingPool, server: countedServer, maxPerIp: 1000 });
    await new Promise((resolve) => countedServer.listen(0, resolve));
    const url = `ws://127.0.0.1:${countedServer.address().port}/ws?matchId=demo`;
    const sockets = [];
    try {
      for (let wave = 0; wave < 4; wave++) {
        await Promise.all(
          Array.from({ length: 75 }, () => new Promise((resolve) => {
            const ws = new WebSocket(url);
            sockets.push(ws);
            ws.once('open', resolve);
            ws.once('error', resolve);
          })),
        );
      }
      await settle(400);
      assert.equal(counts.balls, 0, 'a live-only fan has nothing to replay, so it must not read balls');
      assert.ok(counts.head >= 1 && counts.head <= 20, `300 connections should share a few head lookups, made ${counts.head}`);
      assert.equal(countedHub.fanCount('demo'), 300);
    } finally {
      for (const ws of sockets) ws.terminate();
      countedHub.close();
      await new Promise((resolve) => countedServer.close(resolve));
    }
  });

  it('leaves no trace of a connection to a match that does not exist', async () => {
    const fan = connect('matchId=no-such-match');
    await fan.opened;
    assert.equal(await fan.waitClosed(), 1008);
    await settle(100);
    assert.equal(hub.fanCount('no-such-match'), 0);
  });
});
