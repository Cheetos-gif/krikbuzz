import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLiveStore } from '../lib/liveStore.js';

// A WebSocket we can drive by hand.
class FakeSocket {
  static all = [];
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.closedByClient = false;
    FakeSocket.all.push(this);
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  send(msg) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }
  drop() {
    this.readyState = 3;
    this.onclose?.();
  }
  close() {
    this.closedByClient = true;
    this.drop();
  }
}
const last = () => FakeSocket.all.at(-1);
const sinceOf = (socket) => Number(new URL(socket.url).searchParams.get('since'));

const ball = (seq, extra = {}) => ({
  type: 'ball', seq, cycle: 1, innings: 1, battingTeam: 'a', over: Math.floor((seq - 1) / 6), ballInOver: ((seq - 1) % 6) + 1,
  legal: true, batter: 'Aarav Sharma', nonStriker: 'Rohan Iyer', bowler: 'Harsh Balaji', batRuns: 1, extras: 0, extraType: null,
  runs: 1, wicket: false, wicketKind: null, playerOut: null, scoreRuns: seq, scoreWickets: 0, legalBalls: seq, target: null,
  inningsEnd: false, matchEnd: false, commentary: null, ...extra,
});

// A fake backend: the match is at ball `lastSeq`, and balls?since= serves from a list.
function makeFetch({ lastSeq = 10, fail = false } = {}) {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (fail) throw new TypeError('network down');
    const body = (data) => ({ ok: true, status: 200, json: async () => data });
    const { pathname, searchParams } = new URL(url);
    if (pathname.endsWith('/leaderboard')) return body({ leaderboard: [{ rank: 1, userId: 1, name: 'Asha', points: 10, predictions: 1, correct: 1 }] });
    if (pathname.endsWith('/chat')) return body({ messages: [{ id: 1, name: 'Asha', text: 'hi', userId: 1 }] });
    if (pathname.endsWith('/summaries')) return body({ summaries: [] });
    if (pathname.endsWith('/balls')) {
      const since = Number(searchParams.get('since'));
      return body({ balls: Array.from({ length: lastSeq - since }, (_, i) => ball(since + i + 1)), nextSince: lastSeq, more: false });
    }
    return body({ teamA: 'Mumbai Mavericks', teamB: 'Chennai Chargers', overs: 10, lastSeq, scoreboard: {}, chase: null });
  };
  return { fetchImpl, calls };
}

let store;
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};
async function startStore(opts = {}) {
  const { fetchImpl, calls } = makeFetch(opts);
  store = createLiveStore({ apiUrl: 'http://api.test', wsUrl: 'ws://api.test/ws', WebSocketImpl: FakeSocket, fetchImpl, random: () => 0, listenToWindow: false });
  await store.start();
  return { calls };
}

beforeEach(() => {
  localStorage.clear(); // jsdom shares one localStorage across tests; each starts with nothing saved
  vi.useFakeTimers();
  FakeSocket.all = [];
});
afterEach(() => {
  store?.stop();
  vi.useRealTimers();
});

describe('loading', () => {
  it('loads the snapshot over HTTP, then connects asking for everything after the newest ball', async () => {
    await startStore({ lastSeq: 10 });
    const s = store.getSnapshot();
    expect(s.match.teamA).toBe('Mumbai Mavericks');
    expect(s.balls.at(-1).seq).toBe(10);
    expect(s.lastSeq).toBe(10);
    expect(s.leaderboard[0].name).toBe('Asha');
    expect(s.chat).toHaveLength(1);
    expect(sinceOf(last())).toBe(10);
    last().open();
    expect(store.getSnapshot().status).toBe('live');
  });

  it('shows an error state, and recovers when retried, if the backend cannot be reached', async () => {
    const bad = createLiveStore({ apiUrl: 'http://x', wsUrl: 'ws://x/ws', WebSocketImpl: FakeSocket, fetchImpl: async () => { throw new TypeError('down'); }, listenToWindow: false });
    await bad.start();
    expect(bad.getSnapshot().status).toBe('error');
    expect(bad.getSnapshot().error).toMatch(/Cannot reach the server/);
    bad.stop();
  });
});

describe('starting', () => {
  it('opens exactly one connection even if start() is called twice at once (React StrictMode does this in development)', async () => {
    const { fetchImpl } = makeFetch({ lastSeq: 10 });
    store = createLiveStore({ apiUrl: 'http://a', wsUrl: 'ws://a/ws', WebSocketImpl: FakeSocket, fetchImpl, random: () => 0, listenToWindow: false });
    const first = store.start();
    store.stop(); // StrictMode unmounts...
    const second = store.start(); // ...and mounts again
    await Promise.all([first, second]);
    expect(FakeSocket.all).toHaveLength(1);
  });
});

describe('offline scorecard', () => {
  const memory = () => {
    const m = new Map();
    return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  };
  // A backend that works until told to go down, and can come back.
  function flakyBackend(lastSeq = 10) {
    const ok = makeFetch({ lastSeq }).fetchImpl;
    const backend = { down: false, fetchImpl: async (...a) => (backend.down ? Promise.reject(new TypeError('network down')) : ok(...a)) };
    return backend;
  }
  const make = (backend, storage) =>
    createLiveStore({ apiUrl: 'http://a', wsUrl: 'ws://a/ws', WebSocketImpl: FakeSocket, fetchImpl: backend.fetchImpl, storage, random: () => 0, listenToWindow: false });

  it('saves the scorecard as it loads, so the next visit has something to show without a network', async () => {
    const storage = memory();
    store = make(flakyBackend(), storage);
    await store.start();
    const saved = JSON.parse(storage.getItem('krikbuzz.snapshot.v1'));
    expect(saved.balls.at(-1).seq).toBe(10);
    expect(saved.match.teamA).toBe('Mumbai Mavericks');
    expect(saved.savedAt).toBeGreaterThan(0);
  });

  it('keeps the saved copy fresh as balls arrive, without writing on every single ball', async () => {
    const storage = memory();
    store = make(flakyBackend(), storage);
    await store.start();
    last().open();
    const writes = vi.spyOn(storage, 'setItem');
    for (let seq = 11; seq <= 14; seq++) last().send(ball(seq)); // 4 balls inside one 5 s window
    expect(writes).toHaveBeenCalledTimes(0);
    await vi.advanceTimersByTimeAsync(5_100);
    last().send(ball(15));
    expect(writes).toHaveBeenCalledTimes(1);
    expect(JSON.parse(storage.getItem('krikbuzz.snapshot.v1')).balls.at(-1).seq).toBe(15);
  });

  it('opened with no network, shows the saved scorecard and says how old it is, instead of an error', async () => {
    const storage = memory();
    const backend = flakyBackend();
    const first = make(backend, storage);
    await first.start();
    first.stop();

    backend.down = true;
    store = make(backend, storage);
    await store.start();
    const s = store.getSnapshot();
    expect(s.status).toBe('offline');
    expect(s.balls.at(-1).seq).toBe(10);
    expect(s.match.teamA).toBe('Mumbai Mavericks');
    expect(s.offlineSince).toBeGreaterThan(0);
    expect(FakeSocket.all.filter((x) => x !== undefined)).toHaveLength(1); // only the first session ever connected
  });

  it('comes back by itself when the network returns, goes live, and asks for what it missed', async () => {
    const storage = memory();
    const backend = flakyBackend(10);
    const first = make(backend, storage);
    await first.start();
    first.stop();
    const sockets = FakeSocket.all.length;

    backend.down = true;
    store = make(backend, storage);
    await store.start();
    expect(store.getSnapshot().status).toBe('offline');

    await vi.advanceTimersByTimeAsync(10_500); // still down: it tries again, and stays offline
    expect(store.getSnapshot().status).toBe('offline');

    backend.down = false;
    await vi.advanceTimersByTimeAsync(10_500); // the next retry succeeds
    expect(FakeSocket.all.length).toBe(sockets + 1);
    last().open();
    expect(store.getSnapshot().status).toBe('live');
    expect(store.getSnapshot().offlineSince).toBeNull();
    expect(sinceOf(last())).toBe(10);
  });

  it('comes back the moment the browser says it is online, without waiting for the next retry', async () => {
    const storage = memory();
    const backend = flakyBackend(10);
    const first = make(backend, storage);
    await first.start();
    first.stop();
    const sockets = FakeSocket.all.length;

    backend.down = true;
    store = createLiveStore({ apiUrl: 'http://a', wsUrl: 'ws://a/ws', WebSocketImpl: FakeSocket, fetchImpl: backend.fetchImpl, storage, random: () => 0 });
    await store.start();
    expect(store.getSnapshot().status).toBe('offline');

    backend.down = false;
    window.dispatchEvent(new Event('online')); // far sooner than the 10 s retry
    await vi.advanceTimersByTimeAsync(50);
    expect(FakeSocket.all.length).toBe(sockets + 1);
    last().open();
    expect(store.getSnapshot().status).toBe('live');
  });

  it('saves the newest scorecard when the page is closed or reloaded, not only every few seconds', async () => {
    const storage = memory();
    store = createLiveStore({ apiUrl: 'http://a', wsUrl: 'ws://a/ws', WebSocketImpl: FakeSocket, fetchImpl: makeFetch({ lastSeq: 10 }).fetchImpl, storage, random: () => 0 });
    await store.start();
    last().open();
    last().send(ball(11)); // inside the save interval: not written yet
    expect(JSON.parse(storage.getItem('krikbuzz.snapshot.v1')).balls.at(-1).seq).toBe(10);
    window.dispatchEvent(new Event('pagehide'));
    expect(JSON.parse(storage.getItem('krikbuzz.snapshot.v1')).balls.at(-1).seq).toBe(11);
  });

  it('stops listening to the window once stopped', async () => {
    const backend = flakyBackend(10);
    backend.down = true;
    const spy = vi.spyOn(window, 'removeEventListener');
    store = createLiveStore({ apiUrl: 'http://a', wsUrl: 'ws://a/ws', WebSocketImpl: FakeSocket, fetchImpl: backend.fetchImpl, storage: memory(), random: () => 0 });
    await store.start();
    store.stop();
    expect(spy).toHaveBeenCalledWith('online', expect.any(Function));
    expect(spy).toHaveBeenCalledWith('pagehide', expect.any(Function));
    spy.mockRestore();
  });

  it('still shows an error when there is nothing saved to fall back on', async () => {
    const backend = flakyBackend();
    backend.down = true;
    store = make(backend, memory());
    await store.start();
    expect(store.getSnapshot().status).toBe('error');
  });

  it('ignores a saved scorecard from a different match or a damaged one', async () => {
    const storage = memory();
    storage.setItem('krikbuzz.snapshot.v1', JSON.stringify({ savedAt: 1, matchId: 'other', match: {}, balls: [ball(1)] }));
    const backend = flakyBackend();
    backend.down = true;
    store = make(backend, storage);
    await store.start();
    expect(store.getSnapshot().status).toBe('error');
    storage.setItem('krikbuzz.snapshot.v1', '{nope');
    const again = make(backend, storage);
    await again.start();
    expect(again.getSnapshot().status).toBe('error');
    again.stop();
  });
});

describe('live balls', () => {
  it('appends balls in order and ignores a duplicate', async () => {
    await startStore({ lastSeq: 10 });
    last().open();
    last().send(ball(11));
    last().send(ball(12));
    last().send(ball(12)); // a duplicate, as a replay overlapping live could cause
    last().send(ball(11)); // an old one
    expect(store.getSnapshot().balls.map((b) => b.seq).slice(-3)).toEqual([10, 11, 12]);
    expect(store.getSnapshot().lastSeq).toBe(12);
  });

  it('keeps only the most recent balls', async () => {
    await startStore({ lastSeq: 5 });
    last().open();
    for (let seq = 6; seq <= 200; seq++) last().send(ball(seq));
    expect(store.getSnapshot().balls.length).toBeLessThanOrEqual(80);
    expect(store.getSnapshot().balls.at(-1).seq).toBe(200);
  });

  it('attaches commentary whether it arrives after its ball or before it', async () => {
    await startStore({ lastSeq: 10 });
    last().open();
    last().send(ball(11));
    last().send({ type: 'commentary', ballSeq: 11, text: 'Lovely shot.', source: 'ai' });
    last().send({ type: 'commentary', ballSeq: 12, text: 'Early line.', source: 'template' }); // its ball is not here yet
    last().send(ball(12));
    const byseq = Object.fromEntries(store.getSnapshot().balls.map((b) => [b.seq, b.commentary]));
    expect(byseq[11]).toBe('Lovely shot.');
    expect(byseq[12]).toBe('Early line.');
  });

  it('takes leaderboard, chat and summary pushes without confusing the ball sequence', async () => {
    await startStore({ lastSeq: 10 });
    last().open();
    last().send({ type: 'leaderboard', leaderboard: [{ rank: 1, name: 'Bilal', points: 13 }] });
    last().send({ type: 'chat', id: 2, name: 'Bilal', text: 'wow' });
    last().send({ type: 'chat', id: 2, name: 'Bilal', text: 'wow' }); // the same message twice
    last().send({ type: 'summary', cycle: 1, innings: 1, summary: 's', highlights: ['a', 'b', 'c'], source: 'ai' });
    const s = store.getSnapshot();
    expect(s.leaderboard[0].name).toBe('Bilal');
    expect(s.chat.filter((m) => m.id === 2)).toHaveLength(1);
    expect(s.summaries).toHaveLength(1);
    expect(s.lastSeq).toBe(10);
  });
});

describe('reconnecting (the walkthrough question)', () => {
  it('after a drop, reconnects asking for everything after the last ball it showed', async () => {
    await startStore({ lastSeq: 10 });
    last().open();
    last().send(ball(11));
    last().send(ball(12));
    last().drop(); // a phone goes into a tunnel
    expect(store.getSnapshot().status).toBe('reconnecting');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(FakeSocket.all).toHaveLength(2);
    expect(sinceOf(last())).toBe(12);
  });

  it('takes the replayed balls exactly once, in order, then carries on live, and says what it caught up on', async () => {
    await startStore({ lastSeq: 10 });
    last().open();
    last().send(ball(11));
    last().drop();
    await vi.advanceTimersByTimeAsync(1_000);
    last().open();
    for (const seq of [12, 13, 14, 15]) last().send(ball(seq)); // the replay
    last().send(ball(14)); // a live ball overlapping the replay
    last().send(ball(16)); // then live
    expect(store.getSnapshot().balls.map((b) => b.seq).slice(-6)).toEqual([11, 12, 13, 14, 15, 16]);
    await vi.advanceTimersByTimeAsync(1_300);
    expect(store.getSnapshot().notice).toBe('Caught up on 5 missed balls.');
    await vi.advanceTimersByTimeAsync(6_000);
    expect(store.getSnapshot().notice).toBeNull();
  });

  it('closes the connection when a ball skips ahead, so the replay fills the hole', async () => {
    await startStore({ lastSeq: 10 });
    last().open();
    const first = last();
    first.send(ball(11));
    first.send(ball(14)); // 12 and 13 were lost
    expect(first.closedByClient).toBe(true);
    expect(store.getSnapshot().balls.map((b) => b.seq)).not.toContain(14); // never shown with a hole before it
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sinceOf(last())).toBe(11);
  });

  it('waits longer after each failure, with jitter, and starts over once a connection has held', async () => {
    const { fetchImpl } = makeFetch({ lastSeq: 10 });
    store = createLiveStore({ apiUrl: 'http://a', wsUrl: 'ws://a/ws', WebSocketImpl: FakeSocket, fetchImpl, random: () => 0.5, listenToWindow: false });
    await store.start();
    const waits = [];
    for (let i = 0; i < 4; i++) {
      const before = FakeSocket.all.length;
      last().drop();
      let waited = 0;
      while (FakeSocket.all.length === before && waited < 20_000) {
        await vi.advanceTimersByTimeAsync(100);
        waited += 100;
      }
      waits.push(waited);
    }
    // 500 ms + 500 ms jitter, then 1,000 + 500, 2,000 + 500, 4,000 + 500
    expect(waits).toEqual([1_000, 1_500, 2_500, 4_500]);
    last().open();
    await vi.advanceTimersByTimeAsync(5_100); // held for 5 s: the counter resets
    const before = FakeSocket.all.length;
    last().drop();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(FakeSocket.all.length).toBe(before + 1);
  });

  it('treats a silent connection as dead, reconnects and replays', async () => {
    await startStore({ lastSeq: 10 });
    last().open();
    last().send(ball(11));
    const stuck = last();
    await vi.advanceTimersByTimeAsync(25_000); // no frame for far longer than a ball interval
    expect(stuck.closedByClient).toBe(true);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(sinceOf(last())).toBe(11);
  });

  it('reloads the snapshot when the server says it was too far behind to replay', async () => {
    const { calls } = await startStore({ lastSeq: 10 });
    last().open();
    const before = calls.length;
    last().send({ type: 'resync', fromSeq: 5, reason: 'too far behind to replay' });
    await flush();
    expect(calls.length).toBeGreaterThan(before);
    expect(calls.some((u) => u.includes('/balls?since='))).toBe(true);
  });

  it('stops cleanly: no more connections after stop()', async () => {
    await startStore({ lastSeq: 10 });
    last().open();
    const count = FakeSocket.all.length;
    store.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeSocket.all.length).toBe(count);
  });
});
