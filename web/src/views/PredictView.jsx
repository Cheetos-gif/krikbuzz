import { memo, useEffect, useState } from 'react';
import { EmptyState } from '../components/ui.jsx';
import { api, matchPath } from '../lib/api.js';
import { openOvers, overNumber } from '../lib/format.js';
import { useLive } from '../lib/useStore.js';

const BUCKETS = ['0-5', '6-10', '11+'];

function LeaderboardRows({ rows, userId }) {
  if (rows.length === 0) {
    return <EmptyState title="No predictions yet">Be the first: pick a bucket for the next over.</EmptyState>;
  }
  return (
    <section className="card" aria-labelledby="lb-h">
      <h2 id="lb-h">Leaderboard</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col" className="num">#</th>
              <th scope="col">Fan</th>
              <th scope="col" className="num">Points</th>
              <th scope="col" className="num">Right</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.userId} data-me={r.userId === userId}>
                <td className="num">{r.rank}</td>
                <th scope="row">
                  {r.name}
                  {r.userId === userId && <span className="sr-only"> (you)</span>}
                </th>
                <td className="num">{r.points}</td>
                <td className="num">
                  {r.correct}/{r.predictions}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// Memoised: the rows only redraw when the standings change, not when the page around them re-renders.
export const Leaderboard = memo(LeaderboardRows);

function MyPredictions({ items }) {
  if (items.length === 0) return null;
  return (
    <section className="card" aria-labelledby="mine-h">
      <h2 id="mine-h">Your predictions this innings</h2>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th scope="col">Over</th>
              <th scope="col">Your pick</th>
              <th scope="col" className="num">Points</th>
            </tr>
          </thead>
          <tbody>
            {items.map((p) => (
              <tr key={`${p.innings}-${p.over}`}>
                <th scope="row">{overNumber(p.over)}</th>
                <td>{p.bucket} runs</td>
                <td className="num">{p.points ?? 'waiting'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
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
  const [mine, setMine] = useState([]);
  const [result, setResult] = useState(null); // { ok: boolean, text: string }
  const [busy, setBusy] = useState(false);

  // The fan's choice is kept only while it is still open; if its over starts, the next open one is used.
  // This is worked out here, in render, instead of being copied into state by an effect.
  const over = overs.includes(chosenOver) ? chosenOver : overs[0];
  const alreadyPicked = mine.some((p) => p.innings === innings && p.over === over);

  // Reload "my predictions" when I sign in and whenever new standings arrive (an over was just scored).
  useEffect(() => {
    if (!token) return undefined;
    const controller = new AbortController();
    api(matchPath('/predictions/me'), { token, signal: controller.signal })
      .then((d) => setMine(d.predictions))
      .catch(() => {});
    return () => controller.abort();
  }, [token, leaderboard, innings0]);

  async function submit(e) {
    e.preventDefault();
    if (!bucket) {
      setResult({ ok: false, text: 'Choose how many runs you expect in that over.' });
      return;
    }
    setBusy(true);
    setResult(null);
    try {
      await api(matchPath('/predictions'), { method: 'POST', token, body: { innings, over, bucket } });
      setMine((prev) => [...prev, { innings, over, bucket, points: null }].sort((a, b) => a.over - b.over));
      setResult({ ok: true, text: `Locked in: ${bucket} runs in over ${overNumber(over)}. Points come when the over ends.` });
      setBucket('');
    } catch (err) {
      setResult({ ok: false, text: err.message });
      if (err.status === 409) live.refreshDetail();
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1 className="view-title">Predict the over</h1>
      {!user ? (
        <section className="card">
          <p>Sign in to predict how many runs the next over will bring. Right bucket: 10 points. Next bucket along: 3.</p>
          <button type="button" className="btn" onClick={goAccount}>
            Sign in or create an account
          </button>
        </section>
      ) : overs.length === 0 ? (
        <EmptyState title="No overs left to predict">The innings is almost over.</EmptyState>
      ) : (
        <form className="card" onSubmit={submit} noValidate>
          <div className="field">
            <label htmlFor="over">Which over?</label>
            <select id="over" value={over} onChange={(e) => setChosenOver(Number(e.target.value))}>
              {overs.map((o) => (
                <option key={o} value={o}>
                  Over {overNumber(o)} (innings {innings}){mine.some((p) => p.innings === innings && p.over === o) ? ' · picked' : ''}
                </option>
              ))}
            </select>
          </div>
          <fieldset>
            <legend>Runs in that over</legend>
            <div className="choices">
              {BUCKETS.map((b) => (
                <label className="choice" key={b}>
                  <input type="radio" name="bucket" value={b} checked={bucket === b} onChange={() => setBucket(b)} />
                  <span>{b}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <button type="submit" className="btn" disabled={busy || alreadyPicked}>
            {alreadyPicked ? 'Already predicted' : busy ? 'Locking in…' : 'Lock in prediction'}
          </button>
          <p className="small muted">An over locks the moment its first ball is bowled. One prediction per over.</p>
          <div role="status" aria-live="polite">
            {result && <p className={result.ok ? 'ok' : 'error'}>{result.text}</p>}
          </div>
        </form>
      )}
      <MyPredictions items={mine} />
      <Leaderboard rows={leaderboard} userId={user?.id} />
    </>
  );
}
