import { Router } from 'express';
import { BUCKETS, getLeaderboard } from '../predictions.js';
import { HttpError, asyncRoute } from './util.js';

export function predictionsRouter({ pool, auth }) {
  const router = Router();

  // Predict the runs bucket of one over that has not started yet in the innings being played.
  router.post(
    '/:id/predictions',
    auth.requireAuth,
    asyncRoute(async (req, res) => {
      const { innings, over, bucket } = req.body ?? {};
      if (innings !== 1 && innings !== 2) throw new HttpError(400, 'innings must be 1 or 2');
      if (!Number.isInteger(over) || over < 0) throw new HttpError(400, 'over must be an integer 0 or more');
      if (!BUCKETS.includes(bucket)) throw new HttpError(400, `bucket must be one of ${BUCKETS.join(', ')}`);

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // Lock the match row. A ball is saved under this same lock, so "has this over started?"
        // cannot change between our check and our insert.
        const { rows } = await client.query('SELECT * FROM matches WHERE id = $1 FOR UPDATE', [req.params.id]);
        const match = rows[0];
        if (!match) throw new HttpError(404, 'match not found');
        if (over >= match.overs) throw new HttpError(400, `over must be below ${match.overs}`);

        const state = match.sim_state ?? { cycle: match.cycle, innings: 1 };
        // The innings being played is open, and so is the one after it (its overs have no balls yet).
        // A past innings is closed: those overs are already bowled and scored.
        if (innings < state.innings)
          throw new HttpError(409, `innings ${innings} has finished; predictions are open for innings ${state.innings}`, {
            openInnings: state.innings,
          });

        const started = await client.query(
          `SELECT 1 FROM balls WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_no = $4 LIMIT 1`,
          [match.id, state.cycle, innings, over],
        );
        if (started.rowCount)
          throw new HttpError(409, 'this over has already started; predictions are locked', {
            openInnings: state.innings,
          });

        try {
          await client.query(
            `INSERT INTO predictions (match_id, user_id, cycle, innings, over_no, bucket)
             VALUES ($1, $2, $3, $4, $5, $6)`,
            [match.id, req.user.id, state.cycle, innings, over, bucket],
          );
        } catch (err) {
          // The unique constraint is the real guard: even two racing requests cannot both get in.
          if (err.code === '23505') throw new HttpError(409, 'you already predicted this over');
          throw err;
        }
        await client.query('COMMIT');
        res.json({ prediction: { cycle: state.cycle, innings, over, bucket, points: null } });
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    }),
  );

  // The signed-in fan's own predictions for the innings being played.
  router.get(
    '/:id/predictions/me',
    auth.requireAuth,
    asyncRoute(async (req, res) => {
      const { rows } = await pool.query(
        `SELECT p.cycle, p.innings, p.over_no, p.bucket, p.points
           FROM predictions p JOIN matches m ON m.id = p.match_id
          WHERE p.match_id = $1 AND p.user_id = $2
            AND p.cycle = COALESCE((m.sim_state->>'cycle')::int, m.cycle)
            AND p.innings = COALESCE((m.sim_state->>'innings')::int, 1)
          ORDER BY p.over_no`,
        [req.params.id, req.user.id],
      );
      res.json({
        predictions: rows.map((r) => ({
          cycle: r.cycle, innings: r.innings, over: r.over_no, bucket: r.bucket, points: r.points,
        })),
      });
    }),
  );

  router.get(
    '/:id/leaderboard',
    asyncRoute(async (req, res) => {
      const { rowCount } = await pool.query('SELECT 1 FROM matches WHERE id = $1', [req.params.id]);
      if (!rowCount) throw new HttpError(404, 'match not found');
      res.json({ leaderboard: await getLeaderboard(pool, req.params.id) });
    }),
  );

  return router;
}
