import { oversLabel } from '../lib/format.js';
import { OverChips } from './OverChips.jsx';

// The score, always in reach. On Match it slides in once the big score card has scrolled away; on the other tabs it
// is always there. Tapping it goes back to the top of Match.
// While it is hidden it is `inert`: it cannot be focused, clicked or read out, so a keyboard user never lands on a
// button they cannot see.
export function PinnedBar({ last, chips, shown, stale = false, onClick }) {
  if (!last) return null;
  return (
    <button
      type="button"
      className="pinned"
      data-shown={shown}
      data-stale={stale || undefined}
      inert={!shown}
      onClick={onClick}
      aria-label={`Back to the full score. ${last.scoreRuns} for ${last.scoreWickets} after ${oversLabel(last.legalBalls)} overs${stale ? '. Not live' : ''}`}
    >
      <span className="pin-score" aria-hidden="true">
        {last.scoreRuns}/{last.scoreWickets}
      </span>
      <span className="pin-overs" aria-hidden="true">
        {oversLabel(last.legalBalls)}
      </span>
      <span className="pin-chips" aria-hidden="true">
        <OverChips balls={chips} mini max={4} />
      </span>
    </button>
  );
}
