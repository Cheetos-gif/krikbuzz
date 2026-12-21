// Over-runs prediction rules: buckets, scoring, the leaderboard.
import { bus } from './bus.js';

export const BUCKETS = ['0-5', '6-10', '11+'];
export const POINTS_EXACT = 10;
export const POINTS_NEXT = 3;

export const bucketOf = (runs) => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+');

// Buckets sit on a line: 0-5, 6-10, 11+. "Next to it" means one step along that line.
export const neighbours = (bucket) => {
  const i = BUCKETS.indexOf(bucket);
  return BUCKETS.filter((_, j) => Math.abs(i - j) === 1);
};

export function pointsFor(predicted, actualRuns) {
  const actual = bucketOf(actualRuns);
  if (predicted === actual) return POINTS_EXACT;
  return neighbours(actual).includes(predicted) ? POINTS_NEXT : 0;
}

// An over is finished when its sixth legal ball is bowled, or when the innings ends part-way through it.
export const overFinished = (ball) => (ball.legal && ball.ballInOver === 6) || ball.inningsEnd;

// Scores every unscored prediction for one finished over in a single UPDATE.
// Runs inside the ball's own transaction (see sim/runner.js). Returns how many predictions were scored.
export async function scoreOver(client, { matchId, cycle, innings, over }) {
  const { rows } = await client.query(
    `SELECT COALESCE(SUM(runs), 0)::int AS runs FROM balls
      WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_no = $4`,
    [matchId, cycle, innings, over],
  );
  const actual = bucketOf(rows[0].runs);
  const res = await client.query(
    `UPDATE predictions
        SET points = CASE WHEN bucket = $5 THEN $7::int WHEN bucket = ANY($6::text[]) THEN $8::int ELSE 0 END
      WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_no = $4 AND points IS NULL`,
    [matchId, cycle, innings, over, actual, neighbours(actual), POINTS_EXACT, POINTS_NEXT],
  );
  return res.rowCount;
}

// An innings can end before its later overs are bowled (all out, or the chase won). Predictions for
// those overs can never be scored, so they are settled at 0 instead of sitting unscored forever,
// which would make the leaderboard's prediction counts wrong.
export async function voidUnbowledOvers(client, { matchId, cycle, innings }) {
  const res = await client.query(
    `UPDATE predictions SET points = 0
      WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND points IS NULL`,
    [matchId, cycle, innings],
  );
  return res.rowCount;
}

// All-time standings for a match. Ties share a rank.
export async function getLeaderboard(pool, matchId, limit = 50) {
  const { rows } = await pool.query(
    `SELECT u.id AS user_id, u.name,
            COALESCE(SUM(p.points), 0)::int AS points,
            COUNT(*)::int AS predictions,
            (COUNT(*) FILTER (WHERE p.points = $2))::int AS correct
       FROM predictions p JOIN users u ON u.id = p.user_id
      WHERE p.match_id = $1
      GROUP BY u.id, u.name
      ORDER BY points DESC, correct DESC, u.id
      LIMIT $3`,
    [matchId, POINTS_EXACT, limit],
  );
  return rows.map((r) => ({
    rank: 1 + rows.filter((o) => o.points > r.points).length,
    userId: r.user_id,
    name: r.name,
    points: r.points,
    predictions: r.predictions,
    correct: r.correct,
  }));
}

// Tell every connected fan of the match the new standings.
export async function publishLeaderboard(pool, matchId) {
  const leaderboard = await getLeaderboard(pool, matchId);
  bus.emit('message', { matchId, message: { type: 'leaderboard', leaderboard } });
}
