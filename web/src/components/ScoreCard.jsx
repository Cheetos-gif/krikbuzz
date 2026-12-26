import { useEffect, useRef } from 'react';
import { chaseLine } from '../lib/chase.js';
import { formatRate, oversLabel, runRate, teamName } from '../lib/format.js';

// The poster: team, the score as giant numerals, overs and run rate (or the chase line).
// `stale` is true while the connection is down or the figures come from the offline copy. A score that may be out
// of date must not look live, so the card turns grey and says "Not live".
// `onVisibility(bool)` tells the app when the card has scrolled out of view, which is when the pinned bar slides in.
export function ScoreCard({ match, last, stale = false, onVisibility }) {
  const ref = useRef(null);

  useEffect(() => {
    if (!onVisibility || typeof IntersectionObserver === 'undefined') return undefined;
    // The top 70px count as hidden: that is where the pinned bar sits, so "out of view" means "under the bar".
    const io = new IntersectionObserver(([entry]) => onVisibility(entry.isIntersecting), { rootMargin: '-70px 0px 0px 0px' });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [onVisibility]);

  const chase = chaseLine(last, match);
  const rate = runRate(last.scoreRuns, last.legalBalls);
  const team = teamName(match, last.battingTeam);
  const big = last.scoreRuns >= 100;
  return (
    <section ref={ref} className="card score-card" data-stale={stale || undefined} data-big={big || undefined} aria-labelledby="score-h">
      <h2 id="score-h" className="sr-only">
        Live score
      </h2>
      <p className="score-top">
        <span className="team">
          {team}
          {stale && <span className="tag">Not live</span>}
        </span>
        <span>{last.target !== null ? `Target ${last.target}` : `${last.innings === 1 ? '1st' : '2nd'} innings`}</span>
      </p>
      <p className="score-big">
        {/* key={runs}: a new number remounts the span, which replays its CSS "rise" animation. No state, no effect. */}
        <span aria-hidden="true" className="runs" key={last.scoreRuns}>
          {last.scoreRuns}
        </span>
        <span aria-hidden="true" className="wkts">
          /{last.scoreWickets}
        </span>
        <span className="sr-only">
          {last.scoreRuns} for {last.scoreWickets}
        </span>
      </p>
      <p className="score-meta">
        <span>
          {oversLabel(last.legalBalls)} of {match.overs} overs
        </span>
        <span data-state={chase?.state}>{chase ? chase.text : `Run rate ${formatRate(rate)}`}</span>
      </p>
    </section>
  );
}
