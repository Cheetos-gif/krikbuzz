const ballsText = (n) => (n === 1 ? '1 ball' : `${n} balls`);

// The two batters and the bowler, live on every ball. `crease` comes from creaseOf() in lib/crease.js.
export function Crease({ crease }) {
  if (!crease) return null;
  const { batters, bowler, ended } = crease;
  return (
    <section className="crease" aria-label="Batters and bowler">
      <ul>
        {batters.map((p) => (
          <li key={p.isNew ? 'new' : p.name}>
            <span className="who">{p.name}</span>
            <span className="role">{p.onStrike ? 'on strike' : ''}</span>
            <span className="fig">{p.runs === null ? '' : p.runs}</span>
            <span className="of">{p.balls === null ? '' : ballsText(p.balls)}</span>
          </li>
        ))}
        <li className="bowler">
          <span className="who">{bowler.name}</span>
          <span className="role">{ended || bowler.overDone ? 'last over' : 'bowling'}</span>
          <span className="fig">{bowler.wickets === null ? '' : `${bowler.wickets}/${bowler.runs}`}</span>
          <span className="of">{bowler.overs === null ? '' : `${bowler.overs} overs`}</span>
        </li>
      </ul>
    </section>
  );
}
