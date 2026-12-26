import { useEffect, useRef } from 'react';

function Tables({ card }) {
  return (
    <>
      <table>
        <thead>
          <tr>
            <th scope="col">Batter</th>
            <th scope="col" className="num">Runs</th>
            <th scope="col" className="num">Balls</th>
            <th scope="col" className="num">4s</th>
            <th scope="col" className="num">6s</th>
          </tr>
        </thead>
        <tbody>
          {card.batters.map((b) => (
            <tr key={b.name}>
              <th scope="row">
                {b.name}
                <span className="how">{b.out ? b.outKind : 'not out'}</span>
              </th>
              <td className="num strong">{b.runs}</td>
              <td className="num">{b.balls}</td>
              <td className="num">{b.fours}</td>
              <td className="num">{b.sixes}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <table>
        <thead>
          <tr>
            <th scope="col">Bowler</th>
            <th scope="col" className="num">Overs</th>
            <th scope="col" className="num">Runs</th>
            <th scope="col" className="num">Wickets</th>
          </tr>
        </thead>
        <tbody>
          {card.bowlers.map((b) => (
            <tr key={b.name}>
              <th scope="row">{b.name}</th>
              <td className="num">{b.overs}</td>
              <td className="num">{b.runs}</td>
              <td className="num strong">{b.wickets}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

// A bottom sheet built on the native <dialog>. The browser does the hard parts: focus moves into the sheet and is
// kept there, Escape closes it, everything behind it is unreachable, and focus goes back to the button that opened
// it. We add the backdrop click and the Close button. `card` is from scorecardOf(), or null when nothing is known.
export function ScorecardSheet({ open, onClose, card }) {
  const ref = useRef(null);

  // `open` is the single source of truth; the dialog element follows it.
  useEffect(() => {
    const dialog = ref.current;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby="sheet-h"
      onClose={onClose} // fires for Escape too, so the state always matches the screen
      onClick={(e) => {
        if (e.target === ref.current) onClose(); // a click on the dark backdrop lands on the dialog itself
      }}
    >
      {open && (
        <div className="sheet-body">
          <div className="sheet-head">
            <h2 id="sheet-h">Scorecard</h2>
            <button type="button" className="btn close" onClick={onClose}>
              Close
            </button>
          </div>
          {card ? (
            <>
              <Tables card={card} />
              {card.source === 'scoreboard' && <p className="small muted">These figures are from the last over or wicket, so they can be a few balls behind.</p>}
            </>
          ) : (
            <p>The scorecard is not available yet.</p>
          )}
        </div>
      )}
    </dialog>
  );
}
