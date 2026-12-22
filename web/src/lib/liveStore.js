// The live match, as one framework-free store. It owns the WebSocket, and nothing else touches it.
//
// How it stays correct (this is the client half of "how does a reconnecting fan get missed balls"):
//  - It remembers `lastSeq`, the newest ball it has shown.
//  - Every connection asks for `since=<lastSeq>`, so the server replays exactly what was missed, then
//    goes live. After a drop, this is all it takes.
//  - A ball with seq <= lastSeq is a duplicate and is ignored. A ball that skips ahead (seq > lastSeq+1)
//    means something was lost: the socket is closed so the next connection replays the gap in order.
//  - If the server says `resync` (we were too far behind to replay), the snapshot is loaded again over HTTP.
//  - Reconnect waits an exponential, jittered delay, so 1,000 phones that lose signal together do not
//    all hit the server in the same second.
import { API_URL, MATCH_ID, WS_URL } from '../config.js';
import { api, matchPath } from './api.js';

const KEEP_BALLS = 80; // balls kept in memory; older ones are not shown
const STALE_MS = 15_000; // a ball arrives every 2.5 s, so 15 s of silence means a dead connection
const BACKOFF_BASE_MS = 500;
const BACKOFF_MAX_MS = 8_000;
const OFFLINE_RETRY_MS = 10_000;
const SAVE_KEY = 'krikbuzz.snapshot.v1';
const SAVE_EVERY_MS = 5_000;
const SAVED_BALLS = 30;

export function createLiveStore({
  apiUrl = API_URL,
  wsUrl = WS_URL,
  matchId = MATCH_ID,
  WebSocketImpl = globalThis.WebSocket,
  fetchImpl = (...a) => globalThis.fetch(...a),
  now = Date.now,
  random = Math.random,
  listenToWindow = true,
  storage = globalThis.localStorage,
} = {}) {
  let state = {
    status: 'loading', // loading | live | reconnecting | offline | error
    error: null,
    match: null, // GET /api/matches/:id (teams, overs, scoreboard detail, prediction window)
    balls: [], // oldest first
    lastSeq: 0,
    leaderboard: [],
    chat: [],
    summaries: [],
    notice: null, // a short message such as "Caught up on 5 missed balls"
    updatedAt: null,
    offlineSince: null, // when the scorecard on screen was last up to date, while status is 'offline'
  };
  const listeners = new Set();
  let ws = null;
  let stopped = false;
  let generation = 0; // bumped by every start() and stop(), so a start that was overtaken does nothing
  let attempt = 0;
  let reconnectTimer = null;
  let watchdog = null;
  let noticeTimer = null;
  let stableTimer = null;
  let lastMessageAt = 0;
  let seqWhenReconnected = null;
  let detailTimer = null;
  let offlineTimer = null;
  let lastSavedAt = 0;
  const pendingCommentary = new Map(); // ballSeq -> text, for a line that arrives before its ball

  const set = (patch) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  };
  const get = (path) => api(path, { fetchImpl, base: apiUrl });

  // ---- the last good scorecard, kept on the device -----------------------------------------------
  // Saved at most every few seconds. If the app is opened with no network, this is what is shown.
  function saveSnapshot(force = false) {
    if (!state.match || state.balls.length === 0) return;
    if (!force && now() - lastSavedAt < SAVE_EVERY_MS) return;
    lastSavedAt = now();
    try {
      const { match, balls, leaderboard, summaries } = state;
      storage?.setItem(SAVE_KEY, JSON.stringify({ savedAt: lastSavedAt, matchId, match, balls: balls.slice(-SAVED_BALLS), leaderboard, summaries }));
    } catch {
      /* storage full or blocked: offline viewing is a bonus, never a reason to fail */
    }
  }
  function readSaved() {
    try {
      const saved = JSON.parse(storage?.getItem(SAVE_KEY) ?? 'null');
      return saved?.matchId === matchId && saved.match && Array.isArray(saved.balls) && saved.balls.length ? saved : null;
    } catch {
      return null;
    }
  }

  // ---- snapshot over HTTP ------------------------------------------------------------------------
  async function loadSnapshot() {
    const [match, board, chat, summaries] = await Promise.all([
      get(matchPath()),
      get(matchPath('/leaderboard')),
      get(matchPath('/chat?limit=50')),
      get(matchPath('/summaries')),
    ]);
    const since = Math.max(0, match.lastSeq - KEEP_BALLS);
    const recent = await get(matchPath(`/balls?since=${since}&limit=${KEEP_BALLS + 20}`));
    const balls = recent.balls.slice(-KEEP_BALLS);
    set({
      match,
      balls,
      lastSeq: balls.at(-1)?.seq ?? match.lastSeq,
      leaderboard: board.leaderboard,
      chat: chat.messages,
      summaries: summaries.summaries,
      updatedAt: now(),
    });
    saveSnapshot(true);
  }

  // Detail (batters, bowlers, prediction window) changes slowly, so it is refreshed at the end of an
  // over, on a wicket and at an innings break, instead of on every ball.
  function refreshDetail() {
    if (detailTimer) return;
    detailTimer = setTimeout(async () => {
      detailTimer = null;
      try {
        set({ match: await get(matchPath()) });
      } catch {
        /* the next over will try again; the score line does not depend on this */
      }
    }, 300);
  }

  // ---- WebSocket ---------------------------------------------------------------------------------
  function connect() {
    if (stopped) return;
    clearTimeout(reconnectTimer);
    const socket = new WebSocketImpl(`${wsUrl}?matchId=${encodeURIComponent(matchId)}&since=${state.lastSeq}`);
    ws = socket;
    socket.onopen = () => {
      if (ws !== socket) return;
      lastMessageAt = now();
      set({ status: 'live', error: null });
      // After 5 s of staying up, the next failure starts again from a short wait.
      clearTimeout(stableTimer);
      stableTimer = setTimeout(() => (attempt = 0), 5_000);
      if (seqWhenReconnected !== null) {
        // Replayed balls arrive right after open; once they have, tell the fan what they missed.
        const from = seqWhenReconnected;
        seqWhenReconnected = null;
        setTimeout(() => {
          const missed = state.lastSeq - from;
          if (missed > 0) announce(`Caught up on ${missed} missed ball${missed === 1 ? '' : 's'}.`);
        }, 1_200);
      }
    };
    socket.onmessage = (event) => {
      if (ws !== socket) return;
      lastMessageAt = now();
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      handle(msg);
    };
    socket.onclose = () => {
      if (ws !== socket) return;
      ws = null;
      scheduleReconnect();
    };
    socket.onerror = () => {
      /* onclose always follows and does the work */
    };
  }

  function scheduleReconnect() {
    if (stopped) return;
    if (seqWhenReconnected === null) seqWhenReconnected = state.lastSeq;
    set({ status: 'reconnecting' });
    const wait = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** attempt) + random() * 1_000;
    attempt += 1;
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, wait);
  }

  function reconnectNow() {
    if (stopped) return;
    if (state.status === 'offline') return void start(true); // the network is back: load for real
    if (state.status === 'loading' || state.status === 'error') return;
    if (ws && ws.readyState <= 1) return; // connecting or open already
    attempt = 0;
    connect();
  }

  function handle(msg) {
    switch (msg.type) {
      case 'ball':
        return onBall(msg);
      case 'commentary':
        return onCommentary(msg);
      case 'leaderboard':
        return set({ leaderboard: msg.leaderboard });
      case 'chat':
        return set({ chat: [...state.chat.filter((m) => m.id !== msg.id), msg].slice(-100) });
      case 'summary':
        return set({
          summaries: [msg, ...state.summaries.filter((s) => !(s.cycle === msg.cycle && s.innings === msg.innings))].slice(0, 6),
        });
      case 'resync':
        // Too far behind to replay: reload the picture over HTTP, then keep listening.
        return void loadSnapshot().catch(() => {});
      default:
    }
  }

  function onBall(ball) {
    if (ball.seq <= state.lastSeq) return; // a duplicate: already shown
    if (state.lastSeq > 0 && ball.seq > state.lastSeq + 1) {
      // A ball was skipped. Showing this one would leave a hole, so drop the connection: the next one
      // asks since=lastSeq and the server replays the missing balls in order.
      ws?.close();
      return;
    }
    const commentary = ball.commentary ?? pendingCommentary.get(ball.seq) ?? null;
    pendingCommentary.delete(ball.seq);
    set({ balls: [...state.balls, { ...ball, commentary }].slice(-KEEP_BALLS), lastSeq: ball.seq, updatedAt: now() });
    saveSnapshot();
    if (ball.wicket || ball.inningsEnd || (ball.legal && ball.ballInOver === 6)) refreshDetail();
  }

  function onCommentary({ ballSeq, text }) {
    if (state.balls.some((b) => b.seq === ballSeq)) {
      set({ balls: state.balls.map((b) => (b.seq === ballSeq ? { ...b, commentary: text } : b)) });
    } else {
      pendingCommentary.set(ballSeq, text); // its ball has not arrived yet
      if (pendingCommentary.size > 50) pendingCommentary.delete(pendingCommentary.keys().next().value);
    }
  }

  function announce(text) {
    set({ notice: text });
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => set({ notice: null }), 6_000);
  }

  // ---- lifecycle ---------------------------------------------------------------------------------
  const onOnline = () => reconnectNow();
  const onVisible = () => globalThis.document?.visibilityState === 'visible' && reconnectNow();
  // The page is going away (closed, reloaded, or sent to the background): save the newest scorecard now, so
  // the next offline visit is as fresh as it can be instead of up to one save interval behind.
  const onLeaving = () => saveSnapshot(true);
  function listenToTheWindow() {
    if (!listenToWindow || !globalThis.addEventListener) return;
    stopListeningToTheWindow(); // never register twice
    globalThis.addEventListener('online', onOnline);
    globalThis.addEventListener('pagehide', onLeaving);
    globalThis.document?.addEventListener('visibilitychange', onVisible);
    globalThis.document?.addEventListener('visibilitychange', onHidden);
  }
  const onHidden = () => globalThis.document?.visibilityState === 'hidden' && onLeaving();
  function stopListeningToTheWindow() {
    globalThis.removeEventListener?.('online', onOnline);
    globalThis.removeEventListener?.('pagehide', onLeaving);
    globalThis.document?.removeEventListener('visibilitychange', onVisible);
    globalThis.document?.removeEventListener('visibilitychange', onHidden);
  }

  async function start(quiet = false) {
    const mine = ++generation;
    stopped = false;
    clearTimeout(offlineTimer);
    listenToTheWindow(); // before any network call, so "back online" is heard even if the first load fails
    // A quiet retry (from the offline screen) keeps the saved scorecard on show instead of flashing a spinner.
    if (!quiet) set({ status: 'loading', error: null });
    try {
      await loadSnapshot();
    } catch (err) {
      if (mine !== generation) return;
      const saved = readSaved();
      if (!saved) {
        set({ status: 'error', error: err.message });
        return;
      }
      // No network, but we have the last scorecard: show it, say how old it is, and keep trying.
      set({
        status: 'offline',
        error: err.message,
        match: saved.match,
        balls: saved.balls,
        lastSeq: saved.balls.at(-1).seq,
        leaderboard: saved.leaderboard ?? [],
        summaries: saved.summaries ?? [],
        offlineSince: saved.savedAt,
      });
      offlineTimer = setTimeout(() => start(true), OFFLINE_RETRY_MS);
      return;
    }
    // React StrictMode (development) starts, stops and starts again: only the newest start may connect.
    if (stopped || mine !== generation) return;
    set({ offlineSince: null, status: 'reconnecting' }); // loaded: the socket opening makes it live
    connect();
    // Dead-connection watchdog: the server sends a ball every 2.5 s, so long silence means the socket
    // is stuck (a phone in a tunnel does not always get a close event). Close it and replay.
    clearInterval(watchdog);
    watchdog = setInterval(() => {
      if (ws && ws.readyState === 1 && now() - lastMessageAt > STALE_MS) ws.close();
    }, 5_000);
  }

  function stop() {
    stopped = true;
    generation += 1;
    clearTimeout(reconnectTimer);
    clearTimeout(noticeTimer);
    clearTimeout(stableTimer);
    clearTimeout(detailTimer);
    clearTimeout(offlineTimer);
    clearInterval(watchdog);
    stopListeningToTheWindow();
    const socket = ws;
    ws = null;
    socket?.close();
  }

  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    start,
    stop,
    retry: () => start(),
    refreshDetail,
    // Let a view show its own new chat message at once; the broadcast copy is dropped as a duplicate by id.
    addChat(message) {
      set({ chat: [...state.chat.filter((m) => m.id !== message.id), message].slice(-100) });
    },
    async refreshLeaderboard() {
      set({ leaderboard: (await get(matchPath('/leaderboard'))).leaderboard });
    },
  };
}

export const live = createLiveStore();
