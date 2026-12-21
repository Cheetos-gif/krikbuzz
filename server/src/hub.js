// WebSocket hub: pushes every ball to every fan of a match, and replays missed balls on reconnect.
//
// Connect: /ws?matchId=demo&since=41  (since = the last seq the fan has; omit it for live only)
//
// Every fan is either "catching up" or "live".
//  - catching up: new live balls wait in a per-fan queue while we read the missed balls from Postgres
//  - live:        each new ball is sent straight away
// The switch from catching up to live happens in one synchronous block with no await in it, so a ball
// can never fall into the gap between "database read finished" and "now live". Postgres stays the
// source of truth: if a live ball ever arrives with a gap in seq, we re-read from Postgres.
import { WebSocketServer } from 'ws';
import { bus } from './bus.js';
import { ballsSince } from './store.js';

const HEARTBEAT_MS = 25_000;
const MAX_BUFFERED_BYTES = 1_000_000; // a fan this far behind is dropped; they reconnect and replay

export function createHub({ pool, server, heartbeatMs = HEARTBEAT_MS, log = console }) {
  const wss = new WebSocketServer({ noServer: true });
  const fansByMatch = new Map(); // matchId -> Set<fan>

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname !== '/ws') return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => onConnect(ws, url.searchParams));
  });

  async function onConnect(ws, params) {
    ws.on('error', () => ws.terminate()); // before any await, so a socket error can never crash the process
    const matchId = params.get('matchId');
    const sinceRaw = params.get('since');
    if (!matchId || (sinceRaw !== null && !/^\d+$/.test(sinceRaw))) return ws.close(1008, 'bad matchId or since');

    try {
      const { rows } = await pool.query('SELECT last_seq FROM matches WHERE id = $1', [matchId]);
      if (!rows[0]) return ws.close(1008, 'unknown match');

      const fan = {
        ws,
        matchId,
        mode: 'catching',
        // No `since`: live only. A `since` ahead of the database (e.g. after a data reset) is clamped.
        lastSeq: sinceRaw === null ? rows[0].last_seq : Math.min(Number(sinceRaw), rows[0].last_seq),
        queue: [],
        alive: true,
      };
      if (!fansByMatch.has(matchId)) fansByMatch.set(matchId, new Set());
      fansByMatch.get(matchId).add(fan); // joined before reading, so no ball can be missed
      ws.on('pong', () => (fan.alive = true));
      ws.on('close', () => fansByMatch.get(matchId)?.delete(fan));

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

  async function catchUp(fan) {
    fan.mode = 'catching';
    while (fan.ws.readyState === fan.ws.OPEN) {
      for (const ball of await ballsSince(pool, fan.matchId, fan.lastSeq)) {
        if (fan.ws.readyState !== fan.ws.OPEN) return;
        send(fan, JSON.stringify(ball), ball.seq);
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
