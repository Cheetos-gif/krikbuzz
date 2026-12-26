import { useMemo, useState } from 'react';
import { Crease } from '../components/Crease.jsx';
import { OverChips } from '../components/OverChips.jsx';
import { QuickPredict } from '../components/QuickPredict.jsx';
import { ScoreCard } from '../components/ScoreCard.jsx';
import { ScorecardSheet } from '../components/ScorecardSheet.jsx';
import { SummaryCard } from '../components/SummaryCard.jsx';
import { EmptyState, Skeleton } from '../components/ui.jsx';
import { creaseOf, scorecardOf } from '../lib/crease.js';
import { ballWords, isNotable, kindOf, overBalls, overNumber, oversLabel, teamName } from '../lib/format.js';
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

function BallFeed({ balls }) {
  const recent = balls.slice(-25).reverse();
  return (
    <section className="card" aria-labelledby="feed-h">
      <h2 id="feed-h">Ball by ball</h2>
      <ol className="feed">
        {recent.map((b, i) => (
          <li key={b.seq} data-kind={kindOf(b)}>
            <span className="when">
              <span aria-hidden="true">{oversLabel(b.legalBalls)}</span>
              <span className="sr-only">After {oversLabel(b.legalBalls)} overs</span>
            </span>
            <span>
              <span className="result">{ballWords(b)}</span>
              <span className="muted"> · {b.bowler} to {b.batter}</span>
              <br />
              {b.commentary ? (
                <span className="line">{b.commentary}</span>
              ) : i < 2 ? (
                <span className="pending">Commentary on its way…</span>
              ) : null}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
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
      <ScoreCard match={match} last={last} stale={stale} onVisibility={onScoreVisibility} />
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
      {summaries[0] && <SummaryCard summary={summaries[0]} isCurrent={summaries[0].cycle === match.cycle} />}
      <BallFeed balls={balls} />
      <ScorecardSheet open={sheetOpen} onClose={() => setSheetOpen(false)} card={card} />
    </>
  );
}
