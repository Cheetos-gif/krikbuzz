// WebSocket hub: pushes every ball to every fan of a match, and replays missed balls on reconnect.
//
// Connect: /ws?matchId=demo&since=41  (since = the last seq the fan has; omit it for live only)
//
// Replay is capped at MAX_REPLAY balls. A fan further behind than that (a cold client sending
// since=0 against days of history) is told to refetch the scoreboard over HTTP with a `resync`
// message and then joins live, instead of us pulling tens of thousands of rows per fan.
//
// Every fan is either "catching up" or "live".
//  - catching up: new live balls wait in a per-fan queue while we read the missed balls from Postgres
//  - live:        each new ball is sent straight away
// The switch from catching up to live happens in one synchronous block with no await in it, so a ball
// can never fall into the gap between "database read finished" and "now live". Postgres stays the
// source of truth: if a live ball ever arrives with a gap in seq, we re-read from Postgres.
import { WebSocketServer } from 'ws';
import { bus } from './bus.js';
import { clientIp } from './net.js';
import { REPLAY_PAGE, ballsSince } from './store.js';

const HEARTBEAT_MS = 25_000;
const MAX_BUFFERED_BYTES = 1_000_000; // a fan this far behind is dropped; they reconnect and replay
const MAX_REPLAY = 2000; // balls replayed on reconnect before we tell the fan to resync instead
const MAX_FRAME_BYTES = 4096; // we expect no client messages at all; refuse anything large

export function createHub({ pool, server, heartbeatMs = HEARTBEAT_MS, maxPerIp = 200, trustProxy = 0, clientIpHeader = '', maxReplay = MAX_REPLAY, log = console }) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_FRAME_BYTES });
  const fansByMatch = new Map(); // matchId -> Set<fan>
  const countByIp = new Map(); // ip -> open connections, so one client cannot hold every slot

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname !== '/ws') return socket.destroy();
    // Behind Caddy the socket address is always Caddy's, so read the real one from X-Forwarded-For.
    const ip = clientIp(req, trustProxy, clientIpHeader);
    if ((countByIp.get(ip) ?? 0) >= maxPerIp) {
      socket.write('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n');
      return socket.destroy();
    }
    // Counted RIGHT HERE, in the same synchronous step as the check. Counting later (after the database
    // lookup in onConnect) would let a burst of sockets all pass the check before any was counted, so
    // the cap could be exceeded. The raw socket's 'close' is the one place the count is given back,
    // which covers every way a connection can end, including one that never finishes upgrading.
    countByIp.set(ip, (countByIp.get(ip) ?? 0) + 1);
    socket.once('close', () => {
      const left = (countByIp.get(ip) ?? 1) - 1;
      if (left > 0) countByIp.set(ip, left);
      else countByIp.delete(ip);
    });
    wss.handleUpgrade(req, socket, head, (ws) => onConnect(ws, url.searchParams, ip));
  });

  // "What is the newest ball?" Every connection that asks at the same moment shares ONE database question,
  // so a burst of 1,000 fans costs a handful of queries, not 1,000. Resolves to null for an unknown match.
  const headQueries = new Map();
  function currentHead(matchId) {
    let query = headQueries.get(matchId);
    if (!query) {
      query = pool
        .query('SELECT last_seq FROM matches WHERE id = $1', [matchId])
        .then(({ rows }) => rows[0]?.last_seq ?? null)
        .finally(() => headQueries.delete(matchId));
      headQueries.set(matchId, query);
    }
    return query;
  }

  async function onConnect(ws, params) {
    ws.on('error', () => ws.terminate()); // before any await, so a socket error can never crash the process
    // The hub only pushes; a client that sends data is confused or hostile.
    ws.on('message', () => ws.close(1003, 'this socket does not accept messages'));
    const matchId = params.get('matchId');
    // An absent OR empty `since` means "live only": clients commonly send `&since=` when they have
    // nothing yet, and closing the socket for that would look like a total realtime failure.
    const sinceRaw = params.get('since') || null;
    if (!matchId || (sinceRaw !== null && !/^\d{1,10}$/.test(sinceRaw))) return ws.close(1008, 'bad matchId or since');

    // Join the broadcast list IMMEDIATELY, before any database call. The fan starts in "catching up" mode, so
    // any ball saved from now on waits in its queue. If we joined only after asking the database, a ball
    // saved between "the browser sees the connection open" and "the lookup finishes" would never reach this
    // fan: a 1,000-fan test lost 398 deliveries to exactly that gap. (The per-address count is taken in the
    // upgrade handler, not here: see the comment there.)
    const fan = { ws, matchId, newestSeq: 0, mode: 'catching', lastSeq: 0, queue: [], alive: true };
    if (!fansByMatch.has(matchId)) fansByMatch.set(matchId, new Set());
    fansByMatch.get(matchId).add(fan);
    ws.on('pong', () => (fan.alive = true));
    ws.on('close', () => {
      const fans = fansByMatch.get(matchId);
      fans?.delete(fan);
      if (fans?.size === 0) fansByMatch.delete(matchId); // an unknown match id must not leave an empty entry behind
    });

    try {
      const head = await currentHead(matchId);
      if (head === null) return ws.close(1008, 'unknown match');
      // balls that arrived while we waited have already bumped fan.newestSeq, so keep the larger value.
      fan.newestSeq = Math.max(fan.newestSeq, head);
      // No `since`: live only. The fan starts at the newest ball that existed when it JOINED, which is the
      // head we just read, unless a ball was saved after it joined but before this read finished. That ball
      // is already in the fan's queue and belongs to it: starting at the head would skip it as "old".
      // (Found by a deterministic test with a slow lookup: the head read can already include a ball the fan
      // joined in time to receive.)
      const firstQueued = fan.queue[0]?.seq;
      const liveStart = firstQueued === undefined ? head : Math.min(head, firstQueued - 1);
      // A `since` ahead of the database (e.g. after a data reset) is clamped.
      fan.lastSeq = sinceRaw === null ? liveStart : Math.min(Number(sinceRaw), head);
      await catchUp(fan);
    } catch (err) {
      log.error('hub: connect failed', err);
      ws.close(1011, 'server error');
    }
  }

  const send = (fan, text, seq) => {
    fan.ws.send(text);
    fan.lastSeq = seq;
    if (fan.ws.bufferedAmount > MAX_BUFFERED_BYTES) fan.ws.terminate();
  };

  // Replays everything the fan missed, then switches them to live. Bounded: a fan further behind
  // than MAX_REPLAY is resynced instead, so one cold client cannot pull the whole history.
  async function catchUp(fan) {
    fan.mode = 'catching';
    const floor = fan.newestSeq - maxReplay;
    if (fan.lastSeq < floor) {
      fan.lastSeq = floor;
      fan.ws.send(JSON.stringify({ type: 'resync', fromSeq: floor, reason: 'too far behind to replay' }));
    }
    while (fan.ws.readyState === fan.ws.OPEN) {
      // Only read the database when there is something to replay. A fan who just connected live-only is
      // already at the newest ball, so a burst of connections costs no replay queries at all.
      if (fan.lastSeq < fan.newestSeq) {
        let page = await ballsSince(pool, fan.matchId, fan.lastSeq, REPLAY_PAGE);
        while (page.length === REPLAY_PAGE) {
          for (const ball of page) {
            if (fan.ws.readyState !== fan.ws.OPEN) return;
            send(fan, JSON.stringify(ball), ball.seq);
          }
          page = await ballsSince(pool, fan.matchId, fan.lastSeq, REPLAY_PAGE);
        }
        for (const ball of page) {
          if (fan.ws.readyState !== fan.ws.OPEN) return;
          send(fan, JSON.stringify(ball), ball.seq);
        }
      }
      // --- no await from here to `fan.mode = 'live'` ---
      let gap = false;
      for (const item of fan.queue) {
        if (item.seq <= fan.lastSeq) continue; // already sent from the database
        if (item.seq !== fan.lastSeq + 1) {
          gap = true;
          break;
        }
        send(fan, item.text, item.seq);
      }
      fan.queue = [];
      if (!gap) {
        fan.mode = 'live';
        return;
      }
    }
  }

  // A ball was saved. Turn it into text ONCE and hand the same text to every fan.
  function onBall(ball) {
    const fans = fansByMatch.get(ball.matchId);
    if (!fans) return;
    const text = JSON.stringify(ball);
    for (const fan of fans) {
      fan.newestSeq = Math.max(fan.newestSeq, ball.seq); // keeps the replay floor current
      if (fan.ws.readyState !== fan.ws.OPEN) continue;
      if (fan.mode === 'catching') {
        fan.queue.push({ seq: ball.seq, text });
      } else if (ball.seq === fan.lastSeq + 1) {
        send(fan, text, ball.seq);
      } else if (ball.seq > fan.lastSeq + 1) {
        // A gap: we missed an announcement. Fall back to Postgres for this fan.
        fan.queue.push({ seq: ball.seq, text });
        catchUp(fan).catch((err) => {
          log.error('hub: gap recovery failed', err);
          fan.ws.terminate();
        });
      } // ball.seq <= lastSeq: already sent, ignore
    }
  }
  bus.on('ball', onBall);

  // Chat, leaderboard and other extras are not part of the ball sequence: no seq, no replay.
  // They go to every connected fan of the match straight away.
  function onMessage({ matchId, message }) {
    const fans = fansByMatch.get(matchId);
    if (!fans) return;
    const text = JSON.stringify(message);
    for (const fan of fans) {
      if (fan.ws.readyState !== fan.ws.OPEN) continue;
      fan.ws.send(text);
      if (fan.ws.bufferedAmount > MAX_BUFFERED_BYTES) fan.ws.terminate();
    }
  }
  bus.on('message', onMessage);

  // Heartbeat: a phone that went into a tunnel never says goodbye. Ping everyone; drop whoever did not answer.
  const heartbeat = setInterval(() => {
    for (const fans of fansByMatch.values()) {
      for (const fan of fans) {
        if (!fan.alive) {
          fan.ws.terminate();
          continue;
        }
        fan.alive = false;
        fan.ws.ping();
      }
    }
  }, heartbeatMs);
  heartbeat.unref();

  return {
    fanCount: (matchId) => fansByMatch.get(matchId)?.size ?? 0,
    close() {
      clearInterval(heartbeat);
      bus.off('ball', onBall);
      bus.off('message', onMessage);
      for (const client of wss.clients) client.terminate();
      wss.close();
    },
  };
}
