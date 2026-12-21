import { Router } from 'express';
import { bus } from '../bus.js';
import { HttpError, asyncRoute } from './util.js';

const MAX_LENGTH = 280;

export function chatRouter({ pool, auth, moderator, limiter }) {
  const router = Router();

  const toMessage = (r) => ({
    type: 'chat', id: r.id, matchId: r.match_id, userId: r.user_id, name: r.name, text: r.text, createdAt: r.created_at,
  });

  // Order of checks: login, length, rate limit, moderation. Cheap checks first; the AI is last.
  router.post(
    '/:id/chat',
    auth.requireAuth,
    asyncRoute(async (req, res) => {
      const text = req.body?.text;
      if (typeof text !== 'string' || !text.trim() || text.trim().length > MAX_LENGTH)
        throw new HttpError(400, `text must be 1 to ${MAX_LENGTH} characters`);
      // Counted before the match lookup, so a loop against unknown match ids cannot buy free queries.
      // Every attempt counts, including ones moderation will block, so abuse cannot be spammed for free.
      const limit = limiter.hit(req.user.id);
      if (!limit.allowed) {
        const seconds = Math.ceil(limit.retryAfterMs / 1000);
        res.set('Retry-After', String(seconds));
        throw new HttpError(429, `slow down: try again in ${seconds}s`, { retryAfterMs: limit.retryAfterMs });
      }

      const { rowCount } = await pool.query('SELECT 1 FROM matches WHERE id = $1', [req.params.id]);
      if (!rowCount) throw new HttpError(404, 'match not found');

      const verdict = await moderator.moderate(text.trim());
      if (!verdict.allowed) throw new HttpError(422, 'message blocked by moderation', { reason: verdict.reason });

      // Only clean messages are stored or broadcast.
      const { rows } = await pool.query(
        'INSERT INTO chat_messages (match_id, user_id, text) VALUES ($1, $2, $3) RETURNING id, match_id, user_id, text, created_at',
        [req.params.id, req.user.id, text.trim()],
      );
      const message = toMessage({ ...rows[0], name: req.user.name });
      bus.emit('message', { matchId: req.params.id, message });
      res.json({ message });
    }),
  );

  // Recent messages, oldest first, so a fan opening the chat sees what they missed.
  router.get(
    '/:id/chat',
    asyncRoute(async (req, res) => {
      const raw = req.query.limit ?? '50';
      if (!/^\d+$/.test(raw) || Number(raw) < 1) throw new HttpError(400, 'limit must be a positive integer');
      const limit = Math.min(Number(raw), 100);
      const { rowCount } = await pool.query('SELECT 1 FROM matches WHERE id = $1', [req.params.id]);
      if (!rowCount) throw new HttpError(404, 'match not found');
      const { rows } = await pool.query(
        `SELECT * FROM (
           SELECT c.id, c.match_id, c.user_id, u.name, c.text, c.created_at
             FROM chat_messages c JOIN users u ON u.id = c.user_id
            WHERE c.match_id = $1 ORDER BY c.id DESC LIMIT $2
         ) recent ORDER BY id`,
        [req.params.id, limit],
      );
      res.json({ messages: rows.map(toMessage) });
    }),
  );

  return router;
}
