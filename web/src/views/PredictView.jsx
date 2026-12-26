import { memo, useMemo, useState } from 'react';
import { EmptyState } from '../components/ui.jsx';
import { feedOf, latestResult, resultText } from '../lib/feed.js';
import { openOvers, overNumber } from '../lib/format.js';
import { lockInfo, locksText } from '../lib/overs.js';
import { predictions } from '../lib/predictions.js';
import { BUCKETS } from '../lib/scoring.js';
import { useLive, usePredictions } from '../lib/useStore.js';

// The path of the ball, drawn behind the giant over number. Same shape as the prototype.
const WAVE = 'M-10 300 C60 350 90 140 190 160 S 330 310 380 180';

function LeaderboardRows({ rows, userId }) {
  if (rows.length === 0) {
    return <EmptyState title="No predictions yet">Be the first: pick a range for the next over.</EmptyState>;
  }
  return (
    <section aria-labelledby="lb-h" className="board">
      <div className="board-head">
        <h2 id="lb-h">Leaderboard</h2>
        <span className="muted small">right / points</span>
      </div>
      <ol className="board-rows">
        {rows.map((r) => (
          <li key={r.userId} className="board-row" data-me={r.userId === userId || undefined}>
            <span className="board-pos" aria-hidden="true">
              {r.rank}
            </span>
            <span className="board-name">
              {r.name}
              {r.userId === userId && <span className="sr-only"> (you)</span>}
            </span>
            <span className="board-right" aria-hidden="true">
              {r.correct}/{r.predictions}
            </span>
            <span className="board-pts" aria-hidden="true">
              {r.points}
            </span>
            <span className="sr-only">
              Rank {r.rank}: {r.correct} right out of {r.predictions}, {r.points} points
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

// Memoised: the rows only redraw when the standings change, not when the page around them re-renders.
export const Leaderboard = memo(LeaderboardRows);

function MyPredictions({ items }) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="mine-h" className="mine">
      <h2 id="mine-h">Your picks</h2>
      <ul>
        {items.map((p) => (
          <li key={`${p.innings}-${p.over}`}>
            <span className="mine-over">Over {overNumber(p.over)}</span>
            <span className="mine-bucket">{p.bucket} runs</span>
            <span className="mine-pts" data-won={p.points > 0 || undefined}>
              {p.points === null || p.points === undefined ? 'waiting' : `+${p.points}`}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// "Over 4 went for 14. You called 11+: +10 points." It reads the balls itself, so the rest of the screen does not
// redraw on every ball; the line only changes when an over is scored.
function ScoredLine() {
  const balls = useLive((s) => s.balls);
  const match = useLive((s) => s.match);
  const mine = usePredictions((s) => s.items);
  const text = useMemo(() => {
    const cycle = balls.at(-1)?.cycle ?? 0;
    const picks = mine.map((p) => (p.cycle === undefined ? { ...p, cycle } : p));
    const result = latestResult(feedOf(balls, { match, picks }));
    return result ? resultText(result) : '';
  }, [balls, match, mine]);
  return text ? <p className="scored-line">{text}</p> : null;
}

// How long until the chosen over locks. Reads the newest ball, so it is its own small component.
function LocksLine({ innings, over }) {
  const last = useLive((s) => s.balls.at(-1));
  const info = lockInfo(last, { innings, over });
  const text = locksText(info);
  return <p className="predict-locks">{!info.locked && info.balls ? `${text}, when the over starts.` : `${text}.`}</p>;
}

export function PredictView({ auth, live, goAccount }) {
  const oversPerSide = useLive((s) => s.match.overs);
  const leaderboard = useLive((s) => s.leaderboard);
  // openOvers only reads three fields of the newest ball. Reading them one by one means this screen re-renders
  // when the open overs can change (about once an over), not on every ball.
  const innings0 = useLive((s) => s.balls.at(-1)?.innings);
  const lastOver = useLive((s) => s.balls.at(-1)?.over);
  const inningsEnd = useLive((s) => s.balls.at(-1)?.inningsEnd);
  const { token, user } = auth;
  const last = lastOver === undefined ? undefined : { innings: innings0, over: lastOver, inningsEnd };
  const { innings, overs } = openOvers(last, oversPerSide);

  const [chosenOver, setChosenOver] = useState(null);
  const [bucket, setBucket] = useState('');
  const mine = usePredictions((s) => s.items);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  // The fan's choice is kept only while it is still open; if its over starts, the next open one is used.
  // This is worked out here, in render, instead of being copied into state by an effect.
  const over = overs.includes(chosenOver) ? chosenOver : overs[0];
  const pickFor = (o) => mine.find((p) => p.innings === innings && p.over === o);
  const picked = over === undefined ? undefined : pickFor(over);

  // The fan's picks live in the shared store (lib/predictions.js). <PredictionSync> in App keeps them loaded.

  async function submit(e) {
    e.preventDefault();
    if (!bucket) {
      setError('Choose how many runs you expect in that over.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await predictions.submit({ token, innings, over, bucket });
      setBucket('');
    } catch (err) {
      setError(err.message);
      if (err.status === 409) live.refreshDetail();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1 className="sr-only">Predict the over</h1>
      <div className="pane-col pane-left">
      {overs.length === 0 ? (
        <EmptyState title="No overs left to predict">The innings is almost over.</EmptyState>
      ) : (
        <form className="predict-card" onSubmit={submit} noValidate>
          <h2 className="predict-title">How many runs?</h2>
          <svg className="predict-line" aria-hidden="true" viewBox="0 0 366 494" preserveAspectRatio="none">
            <path d={WAVE} fill="none" strokeWidth="7" />
          </svg>
          <div className="predict-overs" role="group" aria-label="Which over">
            {overs.map((o) => (
              <button
                key={o}
                type="button"
                className="predict-over"
                aria-pressed={o === over}
                aria-label={`Over ${overNumber(o)}${innings === 2 ? ', second innings' : ''}${pickFor(o) ? ', already picked' : ''}`}
                onClick={() => {
                  setChosenOver(o);
                  setError('');
                }}
              >
                <span aria-hidden="true">Over {overNumber(o)}</span>
                {pickFor(o) && <span className="predict-dot" aria-hidden="true" />}
              </button>
            ))}
          </div>
          <div className="predict-num" data-wide={overNumber(over) >= 10 || undefined} aria-hidden="true">
            {overNumber(over)}
          </div>
          <div className="predict-foot">
            {!user ? (
              <>
                <p className="predict-text">Guess the runs in each over and climb the leaderboard.</p>
                <button type="button" className="predict-main" onClick={goAccount}>
                  Sign in to predict
                </button>
              </>
            ) : picked ? (
              <div className="predict-picked" role="status">
                <strong>{picked.bucket}</strong>
                <span>Locked in. We score it when the over ends.</span>
              </div>
            ) : (
              <>
                <LocksLine innings={innings} over={over} />
                <fieldset>
                  <legend className="sr-only">Runs in over {overNumber(over)}</legend>
                  <div className="predict-buckets">
                    {BUCKETS.map((b) => (
                      <label className="choice" key={b}>
                        <input type="radio" name="bucket" value={b} checked={bucket === b} onChange={() => setBucket(b)} />
                        <span>{b}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <button type="submit" className="predict-main predict-lock" disabled={busy} data-ready={bucket || undefined}>
                  {busy ? 'Locking in…' : bucket ? `Lock in ${bucket}` : 'Lock in prediction'}
                </button>
              </>
            )}
            {error && (
              <p className="predict-error" role="alert">
                {error}
              </p>
            )}
          </div>
        </form>
      )}
      <p className="predict-rule">Right range: 10 points. One range away: 3.</p>
      <ScoredLine />
      </div>
      <div className="pane-col pane-right">
      <MyPredictions items={mine} />
      <Leaderboard rows={leaderboard} userId={user?.id} />
      </div>
    </>
  );
}
