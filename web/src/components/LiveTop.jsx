import { useEffect, useMemo, useState } from 'react';
import { creaseOf, scorecardOf } from '../lib/crease.js';
import { overBalls, overNumber } from '../lib/format.js';
import { MOMENT_MS, momentFor } from '../lib/moment.js';
import { useLive } from '../lib/useStore.js';
import { Crease } from './Crease.jsx';
import { OverChips } from './OverChips.jsx';
import { ScoreCard } from './ScoreCard.jsx';
import { ScorecardSheet } from './ScorecardSheet.jsx';

// The live part of Match: the score card, this over, the two batters and the bowler, and the Full scorecard button (with
// its sheet). On a phone it sits at the top of Match. From 1000px it is the shared left panel, drawn ONCE for every tab
// (see LivePanel in App), so it owns the SIX and OUT takeover: one instance means a takeover can only appear once.
export function LiveTop({ stale = false, onScoreVisibility }) {
  const match = useLive((s) => s.match);
  const balls = useLive((s) => s.balls);
  const [sheetOpen, setSheetOpen] = useState(false);

  // Worked out from the balls on every ball. useMemo: only when the balls or the match really changed.
  const crease = useMemo(() => (match ? creaseOf(balls, match) : null), [balls, match]);
  const card = useMemo(() => (sheetOpen && match ? scorecardOf(balls, match) : null), [sheetOpen, balls, match]);

  // SIX and OUT takeovers. Worked out while rendering from the newest ball and the one before it (no effect copies
  // state): only a single new ball right after the one on screen counts, never the first load or a replay.
  const newest = balls.at(-1);
  const [prev, setPrev] = useState(newest ?? null);
  const [moment, setMoment] = useState(null);
  if (newest && newest.seq !== prev?.seq) {
    setPrev(newest);
    const m = momentFor(prev, newest, { stale, visible: typeof document === 'undefined' || !document.hidden });
    if (m) setMoment(m);
  }
  useEffect(() => {
    if (!moment) return undefined;
    const id = setTimeout(() => setMoment(null), MOMENT_MS);
    return () => clearTimeout(id);
  }, [moment]);

  if (!match || balls.length === 0) return null;
  const last = balls.at(-1);
  return (
    <>
      <ScoreCard match={match} last={last} stale={stale} onVisibility={onScoreVisibility} moment={moment ? { ...moment, ball: balls.findLast((b) => b.seq === moment.seq) ?? last } : null} />
      <div className="this-over">
        <span className="muted">Over {overNumber(last.over)}</span>
        <OverChips balls={overBalls(balls)} />
      </div>
      <Crease crease={crease} />
      <button type="button" className="btn outline wide" onClick={() => setSheetOpen(true)}>
        Full scorecard
      </button>
      <ScorecardSheet open={sheetOpen} onClose={() => setSheetOpen(false)} card={card} />
    </>
  );
}
