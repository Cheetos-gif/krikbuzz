import { bus } from '../bus.js';
import { overFinished, publishLeaderboard, scoreOver, voidUnbowledOvers } from '../predictions.js';
import { rowToBall } from '../store.js';
import { initialState, step } from './engine.js';

const INSERT = `
  INSERT INTO balls (
    match_id, seq, cycle, innings, batting_team, over_no, ball_in_over, legal, batter, non_striker, bowler,
    bat_runs, extras, extra_type, runs, wicket, wicket_kind, player_out,
    score_runs, score_wickets, legal_balls, target, innings_end, match_end
  ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)
  RETURNING *`;

// Bowls one ball. The ball and the simulator state are saved in ONE transaction, so a crash can
// never leave a ball without its seq, or a seq without its ball. The match row is locked for the
// duration, which also stops a prediction slipping in while a ball is being saved.
export async function bowlBall(pool, matchId, rng = Math.random, log = console) {
  const client = await pool.connect();
  let saved;
  let scored = 0;
  let brokenConnection = false;
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT * FROM matches WHERE id = $1 FOR UPDATE', [matchId]);
    const match = rows[0];
    if (!match) throw new Error(`unknown match ${matchId}`);

    const state = match.sim_state ?? initialState({ cycle: match.cycle });
    const { ball, state: next } = step(state, rng, { overs: match.overs });
    const seq = match.last_seq + 1;

    const res = await client.query(INSERT, [
      matchId, seq, ball.cycle, ball.innings, ball.battingTeam, ball.over, ball.ballInOver, ball.legal,
      ball.batter, ball.nonStriker, ball.bowler, ball.batRuns, ball.extras, ball.extraType, ball.runs,
      ball.wicket, ball.wicketKind, ball.playerOut, ball.scoreRuns, ball.scoreWickets, ball.legalBalls,
      ball.target, ball.inningsEnd, ball.matchEnd,
    ]);
    await client.query('UPDATE matches SET sim_state = $2, last_seq = $3, cycle = $4 WHERE id = $1', [
      matchId, next, seq, next.cycle,
    ]);
    // When this ball finishes an over, score that over's predictions in the SAME transaction.
    if (overFinished(ball)) {
      scored = await scoreOver(client, { matchId, cycle: ball.cycle, innings: ball.innings, over: ball.over });
      // The innings ended: overs after this one will never be bowled, so settle them at 0.
      if (ball.inningsEnd) {
        scored += await voidUnbowledOvers(client, { matchId, cycle: ball.cycle, innings: ball.innings });
      }
    }
    await client.query('COMMIT');
    saved = rowToBall(res.rows[0]);
  } catch (err) {
    // If even the ROLLBACK fails, the connection is broken (the database went away mid-ball). Handing it back
    // to the pool would let the next ball reuse a dead connection, so it is destroyed instead.
    brokenConnection = !(await client.query('ROLLBACK').then(() => true, () => false));
    throw err;
  } finally {
    client.release(brokenConnection || undefined);
  }
  // Announce only after the commit, so nobody ever hears about a ball that is not in the database.
  bus.emit('ball', saved);
  // New standings go out after the ball, and never hold it up.
  if (scored > 0) publishLeaderboard(pool, matchId).catch((err) => log.error('leaderboard publish failed', err));
  return saved;
}

// Bowls a ball every intervalMs, forever. Each wait is shortened by the time the last ball took,
// so the rhythm does not drift.
export function startSimulator({ pool, matchId, intervalMs, log = console }) {
  let stopped = false;
  let timer;
  async function tick() {
    const started = Date.now();
    try {
      await bowlBall(pool, matchId);
    } catch (err) {
      log.error('simulator: failed to bowl a ball', err);
    }
    if (!stopped) timer = setTimeout(tick, Math.max(0, intervalMs - (Date.now() - started)));
  }
  tick();
  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
