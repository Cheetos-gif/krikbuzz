import { Router } from 'express';
import { latestSummaries } from '../services/summary.js';
import { HttpError, asyncRoute } from './util.js';

const MAX_QUESTION = 300;

export function aiRouter({ pool, auth, asker, askLimiter }) {
  const router = Router();

  // "Ask the match": answers come only from the stored match data. Open to anyone, like the
  // scoreboard, because the answer is the same for every fan. Signed-in fans are limited per
  // account; signed-out ones per address.
  router.post(
    '/:id/ask',
    auth.optionalAuth,
    asyncRoute(async (req, res) => {
      const question = req.body?.question;
      if (typeof question !== 'string' || !question.trim() || question.trim().length > MAX_QUESTION)
        throw new HttpError(400, `question must be 1 to ${MAX_QUESTION} characters`);

      // Counted before any database work, so a flood cannot buy free queries.
      const limit = askLimiter.hit(req.user ? `u${req.user.id}` : `ip${req.ip}`);
      if (!limit.allowed) {
        const seconds = Math.ceil(limit.retryAfterMs / 1000);
        res.set('Retry-After', String(seconds));
        throw new HttpError(429, `slow down: try again in ${seconds}s`, { retryAfterMs: limit.retryAfterMs });
      }

      const result = await asker.ask(req.params.id, question);
      if (!result) throw new HttpError(404, 'match not found');
      res.json({ answer: result.answer, source: result.source });
    }),
  );

  // The latest AI (or template) innings summaries, newest first.
  router.get(
    '/:id/summaries',
    asyncRoute(async (req, res) => {
      const { rowCount } = await pool.query('SELECT 1 FROM matches WHERE id = $1', [req.params.id]);
      if (!rowCount) throw new HttpError(404, 'match not found');
      res.json({ summaries: await latestSummaries(pool, req.params.id) });
    }),
  );

  return router;
}
