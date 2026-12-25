// Database <-> JSON shapes for balls and matches.
import { TEAMS } from './sim/teams.js';

// The demo match never ends, so the balls table grows by ~34,500 rows a day. Every read of it is
// paged: an unbounded `since=0` would otherwise pull the whole history for every fan at once.
//
// MAX_PAGE is the most balls ONE HTTP request (GET /api/matches/:id/balls) returns. 2,000 is about 80 minutes of
// play (one ball every 2.5 s), about 0.9 MB of JSON. A client that is further behind follows `nextSince` while
// `more` is true. It is not unlimited on purpose: after a day the match has tens of thousands of balls.
export const MAX_PAGE = 2000;
// A reconnecting fan's replay over the WebSocket is sent in smaller pages, so many fans catching up at the same
// moment do not each hold a 2,000-row result in memory.
export const REPLAY_PAGE = 500;

export function rowToBall(r) {
  return {
    type: 'ball',
    seq: r.seq,
    matchId: r.match_id,
    cycle: r.cycle,
    innings: r.innings,
    battingTeam: r.batting_team,
    over: r.over_no,
    ballInOver: r.ball_in_over,
    legal: r.legal,
    batter: r.batter,
    nonStriker: r.non_striker,
    bowler: r.bowler,
    batRuns: r.bat_runs,
    extras: r.extras,
    extraType: r.extra_type,
    runs: r.runs,
    wicket: r.wicket,
    wicketKind: r.wicket_kind,
    playerOut: r.player_out,
    scoreRuns: r.score_runs,
    scoreWickets: r.score_wickets,
    legalBalls: r.legal_balls,
    target: r.target,
    inningsEnd: r.innings_end,
    matchEnd: r.match_end,
    commentary: r.commentary,
    createdAt: r.created_at,
  };
}

// Every ball after `since`, oldest first, at most `limit` of them.
export async function ballsSince(pool, matchId, since, limit = MAX_PAGE) {
  const { rows } = await pool.query(
    'SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq LIMIT $3',
    [matchId, since, Math.min(limit, MAX_PAGE)],
  );
  return rows.map(rowToBall);
}

export async function inningsBalls(pool, matchId, cycle, innings) {
  const { rows } = await pool.query(
    'SELECT * FROM balls WHERE match_id = $1 AND cycle = $2 AND innings = $3 ORDER BY seq',
    [matchId, cycle, innings],
  );
  return rows.map(rowToBall);
}

export async function ensureMatch(pool, { id, overs }) {
  await pool.query(
    `INSERT INTO matches (id, team_a, team_b, overs) VALUES ($1, $2, $3, $4)
     ON CONFLICT (id) DO NOTHING`,
    [id, TEAMS.a.name, TEAMS.b.name, overs],
  );
}
