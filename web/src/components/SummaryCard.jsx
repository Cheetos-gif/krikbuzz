import { memo } from 'react';

// The innings summary: a light card with an "AI" or "Auto" chip, the headline and three highlights.
// The demo match loops, so the newest summary can belong to the match that just ended; the label says so.
// Memoised: a new ball does not change the summary, so it is not redrawn.
function Summary({ summary, isCurrent }) {
  return (
    <section className="card light on-light summary-card" aria-labelledby="sum-h">
      <p className="summary-top">
        <span id="sum-h">{isCurrent ? `Innings ${summary.innings} summary` : `Previous match, innings ${summary.innings}`}</span>
        <span className="tag">{summary.source === 'ai' ? 'AI' : 'Auto'}</span>
      </p>
      <p className="summary-head">{summary.summary}</p>
      <ul>
        {summary.highlights.map((h) => (
          <li key={h}>{h}</li>
        ))}
      </ul>
    </section>
  );
}

export const SummaryCard = memo(Summary);
