import { Router } from 'express';
import { computeScorecard, formatOvers, runRate } from '../scorecard.js';
import { ballsSince, inningsBalls } from '../store.js';
import { bowlBall } from '../sim/runner.js';
import { TEAMS } from '../sim/teams.js';

export function matchesRouter({ pool, auth }) {
  const router = Router();

  const asyncRoute = (fn) => (req, res, next) => fn(req, res).catch(next);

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
      });
    }),
  );

  router.get(
    '/:id/balls',
    asyncRoute(async (req, res) => {
      const raw = req.query.since ?? '0';
      if (!/^\d+$/.test(raw)) return res.status(400).json({ error: 'since must be a non-negative integer' });
      const { rowCount } = await pool.query('SELECT 1 FROM matches WHERE id = $1', [req.params.id]);
      if (!rowCount) return res.status(404).json({ error: 'match not found' });
      res.json({ balls: await ballsSince(pool, req.params.id, Number(raw)) });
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
