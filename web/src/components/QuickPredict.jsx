import { useState } from 'react';
import { openOvers, overNumber } from '../lib/format.js';
import { lockInfo, locksText } from '../lib/overs.js';
import { predictions } from '../lib/predictions.js';
import { usePredictions } from '../lib/useStore.js';

export const BUCKETS = ['0-5', '6-10', '11+'];

// Predict the NEXT open over without leaving Match. Two taps on purpose: tap a range, then tap "Lock in", so a
// slip of the thumb never costs a prediction. The picks come from the shared predictions store, the same one the
// Predict tab reads, so a pick made here shows there at once.
export function QuickPredict({ last, oversPerSide, user, token, goAccount, onTooLate }) {
  const items = usePredictions((s) => s.items);
  const { innings, overs } = openOvers(last, oversPerSide);
  const over = overs[0];
  const [choice, setChoice] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (over === undefined) {
    return (
      <section className="card quick" aria-labelledby="quick-h">
        <h2 id="quick-h">Last over of the innings</h2>
        <p className="muted small">There is no later over to predict in this innings.</p>
      </section>
    );
  }

  const picked = items.find((p) => p.innings === innings && p.over === over);
  const info = lockInfo(last, { innings, over });

  function pick(bucket) {
    setChoice(bucket);
    setError('');
    // Signed out: the tap takes you to sign in. The chosen range stays selected, because this tab stays mounted.
    if (!user) goAccount();
  }

  async function lockIn() {
    setBusy(true);
    setError('');
    try {
      await predictions.submit({ token, innings, over, bucket: choice });
      setChoice('');
    } catch (err) {
      setError(err.message);
      if (err.status === 409) onTooLate?.(); // too late: ask the server for the real state of the match
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card quick" aria-labelledby="quick-h">
      <div className="quick-head">
        <h2 id="quick-h">Runs in over {overNumber(over)}?</h2>
        <span className="muted small">{locksText(info)}</span>
      </div>
      {picked ? (
        <p className="quick-picked">
          <strong>{picked.bucket}</strong>
          <span className="muted small">Locked in. We score it when the over ends.</span>
        </p>
      ) : info.locked ? (
        <p className="muted small">This over has started, so it is locked.</p>
      ) : (
        <>
          <fieldset>
            <legend className="sr-only">Runs in over {overNumber(over)}</legend>
            <div className="choices">
              {BUCKETS.map((b) => (
                <label className="choice" key={b}>
                  <input type="radio" name="quick-bucket" value={b} checked={choice === b} onChange={() => pick(b)} />
                  <span>{b}</span>
                </label>
              ))}
            </div>
          </fieldset>
          {choice && user && (
            <button type="button" className="btn lock" onClick={lockIn} disabled={busy}>
              {busy ? 'Locking in…' : `Lock in ${choice}`}
            </button>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
        </>
      )}
    </section>
  );
}
