import { useEffect, useMemo, useState } from 'react';
import { BallFeed } from '../components/BallFeed.jsx';
import { Crease } from '../components/Crease.jsx';
import { OverChips } from '../components/OverChips.jsx';
import { QuickPredict } from '../components/QuickPredict.jsx';
import { ScoreCard } from '../components/ScoreCard.jsx';
import { ScorecardSheet } from '../components/ScorecardSheet.jsx';
import { SummaryCard } from '../components/SummaryCard.jsx';
import { EmptyState, Skeleton } from '../components/ui.jsx';
import { creaseOf, scorecardOf } from '../lib/crease.js';
import { ballWords, isNotable, overBalls, overNumber, oversLabel, teamName } from '../lib/format.js';
import { MOMENT_MS, momentFor } from '../lib/moment.js';
import { useLive } from '../lib/useStore.js';

// What a screen reader hears. It only changes on a wicket, a boundary, an over or an innings break, so
// it is announced at those moments and not every 2.5 seconds. It is derived from the balls during
// render; there is no effect and no extra state.
function announcementFor(balls, match) {
  const b = [...balls].reverse().find(isNotable);
  if (!b) return '';
  const team = teamName(match, b.battingTeam);
  const what = b.inningsEnd ? 'Innings over.' : b.legal && b.ballInOver === 6 && !b.wicket && b.batRuns < 4 ? 'End of the over.' : `${ballWords(b)}.`;
  return `${what} ${team} ${b.scoreRuns} for ${b.scoreWickets} after ${oversLabel(b.legalBalls)} overs.`;
}

// `stale`: the connection is down, so the score may be old. `onScoreVisibility`: tells the app when the score card is
// scrolled out of view (the pinned bar slides in then).
export function MatchView({ auth, goAccount, live, stale = false, onScoreVisibility }) {
  const match = useLive((s) => s.match);
  const balls = useLive((s) => s.balls);
  const summaries = useLive((s) => s.summaries);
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
  if (!match) return <Skeleton lines={4} label="Loading the match" />;
  if (balls.length === 0) {
    return <EmptyState title="Waiting for the first ball">The next delivery will appear here the moment it is bowled.</EmptyState>;
  }
  const last = balls.at(-1);
  const inOver = overBalls(balls);
  return (
    <>
      <h1 className="sr-only">Live match</h1>
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcementFor(balls, match)}
      </div>
      <div className="match-col match-left">
      <ScoreCard match={match} last={last} stale={stale} onVisibility={onScoreVisibility} moment={moment ? { ...moment, ball: balls.findLast((b) => b.seq === moment.seq) ?? last } : null} />
      <div className="this-over">
        <span className="muted">Over {overNumber(last.over)}</span>
        <OverChips balls={inOver} />
      </div>
      <Crease crease={crease} />
      <button type="button" className="btn outline wide" onClick={() => setSheetOpen(true)}>
        Full scorecard
      </button>
      <QuickPredict
        last={last}
        oversPerSide={match.overs}
        user={auth.user}
        token={auth.token}
        goAccount={goAccount}
        onTooLate={live.refreshDetail}
      />
      </div>
      <div className="match-col match-right">
      {summaries[0] && <SummaryCard summary={summaries[0]} isCurrent={summaries[0].cycle === match.cycle} />}
      <BallFeed balls={balls} match={match} />
      </div>
      <ScorecardSheet open={sheetOpen} onClose={() => setSheetOpen(false)} card={card} />
    </>
  );
}
