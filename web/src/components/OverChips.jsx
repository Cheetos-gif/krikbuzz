import { ballSymbol, ballWords, kindOf } from '../lib/format.js';

// The balls of one over as round chips. A chip shows the symbol ("4", "W", "Wd"); a screen reader hears the words.
// `mini` is the small version inside the pinned bar.
export function OverChips({ balls, label = 'Balls this over', mini = false, max }) {
  const shown = max ? balls.slice(-max) : balls;
  return (
    <ol className="ball-chips" data-mini={mini || undefined} aria-label={label}>
      {shown.map((b) => (
        // key=seq: a new ball adds one new item, and the chips already there are left alone (no re-render of them).
        <li key={b.seq} className="ball-chip" data-kind={kindOf(b)} aria-label={ballWords(b)}>
          <span aria-hidden="true">{ballSymbol(b)}</span>
        </li>
      ))}
    </ol>
  );
}
