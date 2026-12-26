import { useEffect, useRef, useState } from 'react';
import { oversLabel, teamName } from '../lib/format.js';
import { CLOSE_MS, DRAW_MS, SEEN_KEY, nextCaught, runsSize, shortTeam, wicketsSize } from '../lib/opening.js';
import { useLive } from '../lib/useStore.js';

const LOOP = 'M-10 470 C50 500 130 470 116 380 S 30 130 190 116 S 372 300 262 392 S 180 520 236 600 S 330 700 400 590';

// The opening poster, drawn over the page. The page underneath is already live, so this never holds anything up; it is
// hidden from screen readers (they get the live page at once) and any tap, key press or scroll skips it.
export function Opening({ onDone }) {
  const match = useLive((s) => s.match);
  const last = useLive((s) => s.balls.at(-1));
  // How many balls of this innings are really in memory: the counter climbs to this.
  const total = useLive((s) => {
    const l = s.balls.at(-1);
    return l ? s.balls.filter((b) => b.cycle === l.cycle && b.innings === l.innings).length : 0;
  });
  const [phase, setPhase] = useState('in'); // in -> closing -> (done)
  const [caught, setCaught] = useState(0);
  const timers = useRef([]);

  useEffect(() => {
    try {
      sessionStorage.setItem(SEEN_KEY, '1');
    } catch {
      /* storage blocked: it plays again on the next load, which is harmless */
    }
  }, []);

  const close = () => setPhase((p) => (p === 'in' ? 'closing' : p));

  useEffect(() => {
    timers.current.push(setTimeout(close, DRAW_MS));
    // Touch, wheel and keys are the ways a fan scrolls. A "scroll" event on its own is NOT counted unless the page really moved:
    // changing screen calls scrollTo (to restore where the screen was), and that fires a scroll event right as the opening
    // starts. Counting it would end the opening the moment it began.
    const skip = () => close();
    const startY = window.scrollY;
    const moved = () => {
      if (Math.abs(window.scrollY - startY) > 24) close();
    };
    const events = ['pointerdown', 'keydown', 'wheel', 'touchmove'];
    events.forEach((e) => window.addEventListener(e, skip, { passive: true, capture: true }));
    window.addEventListener('scroll', moved, { passive: true });
    return () => {
      timers.current.forEach(clearTimeout);
      events.forEach((e) => window.removeEventListener(e, skip, { capture: true }));
      window.removeEventListener('scroll', moved);
    };
  }, []);

  useEffect(() => {
    if (phase !== 'closing') return undefined;
    const id = setTimeout(onDone, CLOSE_MS + 40);
    return () => clearTimeout(id);
  }, [phase, onDone]);

  useEffect(() => {
    if (caught >= total) return undefined;
    const id = setTimeout(() => setCaught((c) => nextCaught(c, total)), 40);
    return () => clearTimeout(id);
  }, [caught, total]);

  if (!last || !match) return null;
  return (
    <div className="opening" data-phase={phase} aria-hidden="true">
      <div className="opening-inner">
        <div className="opening-head">
          <span>Krikbuzz</span>
          <span>Live</span>
        </div>
        <div className="opening-runs" style={{ fontSize: `${runsSize(last.scoreRuns)}cqw` }}>
          {last.scoreRuns}
        </div>
        <div className="opening-wkts" style={{ fontSize: `${wicketsSize(last.scoreWickets)}cqw` }}>
          {last.scoreWickets}
        </div>
        <svg className="opening-line" viewBox="0 0 390 844" preserveAspectRatio="xMidYMid slice">
          <path d={LOOP} pathLength="1" fill="none" strokeWidth="9" />
        </svg>
        <p className="opening-title">
          {shortTeam(teamName(match, 'a'))} v {shortTeam(teamName(match, 'b'))}
          <span>{oversLabel(last.legalBalls)} overs</span>
        </p>
        <div className="opening-foot">
          <p>
            <span>{caught < total ? 'Catching you up' : 'All caught up'}</span>
            <span>
              {caught} of {total}
            </span>
          </p>
          <button type="button" tabIndex={-1} onClick={close}>
            Go to the match
          </button>
        </div>
      </div>
    </div>
  );
}
