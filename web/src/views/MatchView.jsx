import { BallFeed } from '../components/BallFeed.jsx';
import { LiveTop } from '../components/LiveTop.jsx';
import { QuickPredict } from '../components/QuickPredict.jsx';
import { SummaryCard } from '../components/SummaryCard.jsx';
import { EmptyState, Skeleton } from '../components/ui.jsx';
import { ballWords, isNotable, oversLabel, teamName } from '../lib/format.js';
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
// scrolled out of view (the pinned bar slides in then). `wide`: from 1000px the score card, this over and the batters
// are the shared left panel (drawn once by the app, for every tab), so Match draws only its right-hand side.
export function MatchView({ auth, goAccount, live, stale = false, onScoreVisibility, wide = false }) {
  const match = useLive((s) => s.match);
  const balls = useLive((s) => s.balls);
  const summaries = useLive((s) => s.summaries);

  if (!match) return <Skeleton lines={4} label="Loading the match" />;
  if (balls.length === 0) {
    return <EmptyState title="Waiting for the first ball">The next delivery will appear here the moment it is bowled.</EmptyState>;
  }
  const last = balls.at(-1);
  const quick = (
    <QuickPredict last={last} oversPerSide={match.overs} user={auth.user} token={auth.token} goAccount={goAccount} onTooLate={live.refreshDetail} />
  );
  const rest = (
    <>
      {summaries[0] && <SummaryCard summary={summaries[0]} isCurrent={summaries[0].cycle === match.cycle} />}
      <BallFeed balls={balls} match={match} />
    </>
  );
  return (
    <>
      <h1 className="sr-only">Live match</h1>
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcementFor(balls, match)}
      </div>
      {wide ? (
        <div className="match-col match-right">
          {quick}
          {rest}
        </div>
      ) : (
        <>
          <div className="match-col match-left">
            <LiveTop stale={stale} onScoreVisibility={onScoreVisibility} />
            {quick}
          </div>
          <div className="match-col match-right">{rest}</div>
        </>
      )}
    </>
  );
}
