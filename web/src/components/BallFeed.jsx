import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { feedOf, mergePicks } from '../lib/feed.js';
import { ballAt, ballSymbol, ballWords, kindOf } from '../lib/format.js';
import { holdFeed, waitingText } from '../lib/hold.js';
import { usePredictions } from '../lib/useStore.js';

// The red line runs down the left of the feed. Each delivery is a chip on it; each finished over interrupts it with a
// chapter: a giant over number with the line looping through. Newest first.

const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// One delivery. memo: a new ball adds a row and leaves every row already there alone. Only the newest row changes when
// the next ball arrives (it stops being "newest"), and a row whose commentary just arrived.
const BallRow = memo(function BallRow({ ball, newest }) {
  const kind = kindOf(ball);
  const line = ball.commentary ?? (newest ? null : ballWords(ball));
  return (
    <li className="feed-ball" data-kind={kind} data-new={newest || undefined}>
      <span className="feed-chip" aria-hidden="true">
        {ballSymbol(ball)}
      </span>
      <p className="feed-meta">
        <span className="feed-at">
          <span aria-hidden="true">{ballAt(ball)}</span>
          <span className="sr-only">Over {ballAt(ball)}, </span>
        </span>
        <span>
          {ball.bowler} to {ball.batter}
        </span>
      </p>
      {line ? <p className="feed-line">{line}</p> : <p className="feed-line feed-pending">Commentary on its way…</p>}
      <span className="sr-only">{ballWords(ball)}</span>
    </li>
  );
});

// The path of the ball, looping once through the numeral. The same path in every chapter.
const LOOP = 'M38 0 C38 70 10 128 96 132 S 300 20 344 96 S 250 262 150 226 S 38 236 38 356';

const Chapter = memo(function Chapter({ number, runs, wickets, score, points, right }) {
  const title = `Over ${number}`;
  const summary = `${runs} ${runs === 1 ? 'run' : 'runs'}, ${wickets} ${wickets === 1 ? 'wicket' : 'wickets'}`;
  return (
    <li className="feed-chapter" data-right={right || undefined}>
      <section aria-label={`${title}: ${summary}, ${score}${points ? `, your pick scored ${points} points` : ''}`}>
        <div className="chapter-num" data-wide={number >= 10 || undefined} aria-hidden="true">
          {number}
        </div>
        <svg className="chapter-line" aria-hidden="true" viewBox="0 0 390 356" width="390" height="356">
          <path d={LOOP} pathLength="1" strokeDasharray="1" fill="none" strokeWidth="7" />
        </svg>
        <div className="chapter-text" aria-hidden="true">
          <p className="chapter-row">
            <span className="chapter-title">{title}</span>
            <span className="chapter-score">{score}</span>
          </p>
          <p className="chapter-row chapter-sum">
            <span>{summary}</span>
            {points && <b>+{points} points</b>}
          </p>
        </div>
      </section>
    </li>
  );
});

const InningsMark = memo(function InningsMark({ title, detail }) {
  return (
    <li className="feed-innings">
      <h3>{title}</h3>
      <p>{detail}</p>
    </li>
  );
});

// Is the top of the feed above the top of the screen? Then the fan has scrolled down into it and is reading. An
// IntersectionObserver tells us only when that flips, so there is no scroll listener and no work on every pixel.
function useReading(sentinelRef) {
  const [reading, setReading] = useState(false);
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return undefined;
    // The first 70px is under the pinned score bar, so a row there is not really in view.
    const io = new IntersectionObserver(
      ([entry]) => setReading(!entry.isIntersecting && entry.boundingClientRect.top < (entry.rootBounds?.top ?? 0)),
      { rootMargin: '-70px 0px 0px 0px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [sentinelRef]);
  return [reading, setReading];
}

// `balls`: everything the store has (up to 80). While the fan reads, the list stays exactly as it was and a pill counts
// the balls they are missing: Safari has no scroll anchoring, so adding rows above would shove the text they are reading.
export function BallFeed({ balls, match }) {
  const sentinel = useRef(null);
  const [reading, setReading] = useReading(sentinel);
  const [held, setHeld] = useState(null);
  const hold = holdFeed(held, balls, reading);
  if (hold.held !== held) setHeld(hold.held); // derived from props and a flag: adjusting state during render, not an effect

  // The picks the chapters need. Kept across innings (the server only lists the current one).
  const mine = usePredictions((s) => s);
  const cycle = hold.shown.at(-1)?.cycle ?? 0;
  const [known, setKnown] = useState({ token: null, picks: [] });
  const merged = mergePicks(known, mine, cycle);
  if (merged !== known) setKnown(merged);

  const items = useMemo(() => feedOf(hold.shown, { match, picks: known.picks }), [hold.shown, match, known.picks]);

  const release = useCallback(() => {
    setReading(false);
    window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }, [setReading]);

  return (
    <section className="feed-wrap" aria-labelledby="feed-h">
      <h2 id="feed-h" className="feed-title">
        Ball by ball
      </h2>
      <div ref={sentinel} className="feed-start" aria-hidden="true" />
      <ol className="feed">
        {items.map((it) =>
          it.kind === 'ball' ? (
            <BallRow key={it.key} ball={it.ball} newest={it.newest} />
          ) : it.kind === 'chapter' ? (
            <Chapter key={it.key} number={it.number} runs={it.runs} wickets={it.wickets} score={it.score} points={it.points} right={it.right} />
          ) : (
            <InningsMark key={it.key} title={it.title} detail={it.detail} />
          ),
        )}
      </ol>
      {hold.waiting > 0 && (
        <button type="button" className="new-balls" onClick={release}>
          {waitingText(hold.waiting)}
        </button>
      )}
    </section>
  );
}
