import { Router } from 'express';
import { BUCKETS } from '../predictions.js';
import { computeScorecard, formatOvers, runRate } from '../scorecard.js';
import { MAX_PAGE, ballsSince, inningsBalls } from '../store.js';
import { bowlBall } from '../sim/runner.js';
import { asyncRoute } from './util.js';
import { TEAMS } from '../sim/teams.js';

export function matchesRouter({ pool, auth }) {
  const router = Router();

  // Latest score snapshot of every match, from the newest ball's stored totals.
  router.get(
    '/',
    asyncRoute(async (req, res) => {
      const { rows } = await pool.query(
        `SELECT m.*, b.score_runs, b.score_wickets, b.legal_balls, b.innings AS b_innings, b.batting_team
           FROM matches m
           LEFT JOIN balls b ON b.match_id = m.id AND b.seq = m.last_seq
          ORDER BY m.created_at`,
      );
      res.json({
        matches: rows.map((m) => ({
          id: m.id,
          teamA: m.team_a,
          teamB: m.team_b,
          overs: m.overs,
          cycle: m.cycle,
          status: 'live',
          lastSeq: m.last_seq,
          lastBall:
            m.last_seq === 0
              ? null
              : {
                  innings: m.b_innings,
                  battingTeam: m.batting_team,
                  runs: m.score_runs,
                  wickets: m.score_wickets,
                  overs: formatOvers(m.legal_balls),
                },
        })),
      });
    }),
  );

  // Full scoreboard for the innings in progress (plus the first innings score during a chase).
  router.get(
    '/:id',
    asyncRoute(async (req, res) => {
      const { rows } = await pool.query('SELECT * FROM matches WHERE id = $1', [req.params.id]);
      const m = rows[0];
      if (!m) return res.status(404).json({ error: 'match not found' });

      const state = m.sim_state ?? { cycle: m.cycle, innings: 1, battingTeam: 'a', target: null };
      const card = computeScorecard(await inningsBalls(pool, m.id, state.cycle, state.innings));
      const totalBalls = m.overs * 6;

      let firstInnings = null;
      if (state.innings === 2) {
        const first = computeScorecard(await inningsBalls(pool, m.id, state.cycle, 1));
        firstInnings = { runs: first.runs, wickets: first.wickets, overs: first.overs };
      }
      const chase =
        state.target === null
          ? null
          : {
              target: state.target,
              runsNeeded: Math.max(0, state.target - card.runs),
              ballsLeft: totalBalls - card.legalBalls,
              requiredRate:
                totalBalls - card.legalBalls > 0
                  ? runRate(Math.max(0, state.target - card.runs), totalBalls - card.legalBalls)
                  : null,
            };

      // Which over a fan can predict right now, so a client never has to guess.
      const nextOver = Math.floor(card.legalBalls / 6) + 1;
      const predictionWindow =
        nextOver < m.overs
          ? { innings: state.innings, nextOver, buckets: BUCKETS }
          : { innings: state.innings === 1 ? 2 : state.innings, nextOver: null, buckets: BUCKETS };

      res.json({
        id: m.id,
        teamA: m.team_a,
        teamB: m.team_b,
        overs: m.overs,
        cycle: state.cycle,
        innings: state.innings,
        battingTeam: state.battingTeam,
        battingTeamName: TEAMS[state.battingTeam].name,
        lastSeq: m.last_seq,
        scoreboard: card,
        firstInnings,
        chase,
        predictionWindow,
      });
    }),
  );

  // Every ball after `since`, oldest first. Paged: the demo match never ends, so an unbounded
  // `since=0` would return the whole history. `nextSince` and `more` let a client page on.
  router.get(
    '/:id/balls',
    asyncRoute(async (req, res) => {
      // An empty `since=` means the same as omitting it: a client with nothing yet starts at 0.
      const raw = req.query.since || '0';
      // Capped at int4: `seq` is an integer column, so a bigger number would error in Postgres.
      if (!/^\d{1,10}$/.test(raw) || Number(raw) > 2_147_483_647)
        return res.status(400).json({ error: 'since must be a non-negative integer' });
      const rawLimit = req.query.limit || String(MAX_PAGE);
      if (!/^\d{1,4}$/.test(rawLimit) || Number(rawLimit) < 1)
        return res.status(400).json({ error: `limit must be an integer from 1 to ${MAX_PAGE}` });

      const { rowCount } = await pool.query('SELECT 1 FROM matches WHERE id = $1', [req.params.id]);
      if (!rowCount) return res.status(404).json({ error: 'match not found' });
      const limit = Math.min(Number(rawLimit), MAX_PAGE);
      const balls = await ballsSince(pool, req.params.id, Number(raw), limit);
      res.json({
        balls,
        nextSince: balls.length ? balls.at(-1).seq : Number(raw),
        more: balls.length === limit,
      });
    }),
  );

  // Admin only: bowl extra balls right now (on top of the simulator's own schedule).
  router.post(
    '/:id/simulate',
    auth.requireAuth,
    auth.requireRole('admin'),
    asyncRoute(async (req, res) => {
      const count = req.body?.balls ?? 1;
      if (!Number.isInteger(count) || count < 1 || count > 50)
        return res.status(400).json({ error: 'balls must be an integer from 1 to 50' });
      const { rowCount } = await pool.query('SELECT 1 FROM matches WHERE id = $1', [req.params.id]);
      if (!rowCount) return res.status(404).json({ error: 'match not found' });
      const balls = [];
      for (let i = 0; i < count; i++) balls.push(await bowlBall(pool, req.params.id));
      res.json({ balls });
    }),
  );

  return router;
}
