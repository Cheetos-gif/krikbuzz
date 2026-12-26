import { ConnectionBadge } from '../components/ui.jsx';
import { isStale, useEverLive } from '../lib/connection.js';
import { oversLabel, teamName } from '../lib/format.js';
import { shortTeam } from '../lib/opening.js';
import { useLive } from '../lib/useStore.js';
import batArt from '../assets/mascot-bat.svg?raw';
import runArt from '../assets/mascot-run.svg?raw';

// The mascots are drawn INTO the page (like Mascot.jsx does for sign in), so nothing is an <img>. The files hold the artwork
// inside their own <svg>; the page needs only the shapes, to place them inside its own lettering.
const innerOf = (svg) => svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
const RUN = innerOf(runArt);
const BAT = innerOf(batArt);

// Lettering in the SVG is aria-hidden: the real headline is one <h1>. Each art block is drawn for one width only (a phone
// block, a laptop block); CSS shows the right one, and both are hidden from screen readers.
const HERO_TEXT = { fontFamily: 'Archivo', fontWeight: 900, fontSize: 200 };
const BIG = { fontFamily: 'Archivo', fontWeight: 900 };

// The live score chip: the REAL batting team, score and overs, once there is data, and never the word "Live" unless the
// connection is live (otherwise the usual connection badge says what is happening).
function LiveChip() {
  const status = useLive((s) => s.status);
  const match = useLive((s) => s.match);
  const last = useLive((s) => s.balls.at(-1));
  const everLive = useEverLive(status);
  if (!match || !last) return null;
  const stale = isStale(status, everLive);
  return (
    <p className="home-chip">
      <ConnectionBadge status={status} everLive={everLive} />
      <b>
        {shortTeam(teamName(match, last.battingTeam))} {last.scoreRuns}/{last.scoreWickets}
      </b>
      <span className="muted">
        {stale ? 'last seen ' : ''}
        {oversLabel(last.legalBalls)} overs
      </span>
    </p>
  );
}

const PANELS = [
  { n: '2.5', say: '2.5', tone: 'chalk', stretch: '68%', title: 'seconds between balls', text: 'Each ball reaches you as it is bowled. Lose signal, and you get back every ball you missed.', path: 'M-10 120 C70 20 150 330 230 260 S 330 60 400 230' },
  { n: '10', say: '10', tone: 'lime', stretch: '92%', title: 'points for a right call', text: 'Guess the runs in the next over before it starts. One range away still earns 3.', path: 'M-10 230 C60 360 120 60 210 90 S 330 330 400 150' },
  { n: '0', say: '0', tone: 'card', stretch: '125%', title: 'made-up numbers', text: 'Ask who is top scorer, typed or out loud. Answers come only from this match.', path: 'M-10 150 C40 20 110 60 150 170 S 300 330 330 200 S 370 90 400 110' },
];

// `watch`: go to Match (the opening plays there). `join(mode)`: open Account as 'login' or 'signup'. The home page is a layer
// over the app, so the live connection is already running underneath and the match is ready when the fan taps Watch live.
export function HomeView({ watch, join, user = null }) {
  return (
    <div className="home">
      <section className="home-hero">
        <header className="home-head">
          <span className="home-brand">Krikbuzz</span>
          <button type="button" className="home-signin" onClick={() => join('login')} aria-label={user ? `Account: ${user.name}` : 'Sign in'}>
            {user ? user.name.split(' ')[0] : 'Sign in'}
          </button>
        </header>
        <h1 className="sr-only">Never miss a ball</h1>

        {/* phone art */}
        <svg className="home-art home-art--phone" aria-hidden="true" viewBox="0 0 390 772">
          <text x="-4" y="148" textLength="398" lengthAdjust="spacingAndGlyphs" style={{ ...HERO_TEXT, fontStretch: '75%' }} fill="var(--lime)">NEVER</text>
          <text x="-4" y="300" textLength="398" lengthAdjust="spacingAndGlyphs" style={{ ...HERO_TEXT, fontStretch: '75%' }} fill="var(--lime)">MISS A</text>
          <text x="-4" y="452" textLength="398" lengthAdjust="spacingAndGlyphs" style={{ ...HERO_TEXT, fontStretch: '90%' }} fill="var(--lime)">BALL</text>
          <path className="home-trail" d="M-10 470 C30 560 90 560 130 500 S 170 430 222 436" pathLength="1" fill="none" stroke="var(--red)" strokeWidth="9" strokeLinecap="round" />
          <g transform="translate(104 282) scale(.8)">
            <g className="home-bob" dangerouslySetInnerHTML={{ __html: RUN }} />
          </g>
        </svg>

        {/* laptop art */}
        <svg className="home-art home-art--laptop" aria-hidden="true" viewBox="0 0 1440 828" preserveAspectRatio="xMidYMid meet">
          <text x="40" y="276" textLength="1360" lengthAdjust="spacingAndGlyphs" style={{ ...BIG, fontSize: 350, fontStretch: '75%' }} fill="var(--lime)">NEVER MISS</text>
          <text x="40" y="556" textLength="780" lengthAdjust="spacingAndGlyphs" style={{ ...BIG, fontSize: 350, fontStretch: '75%' }} fill="var(--lime)">A BALL</text>
          <path className="home-trail" d="M-20 640 C180 560 420 700 640 640 S 900 380 1040 470" pathLength="1" fill="none" stroke="var(--red)" strokeWidth="12" strokeLinecap="round" />
          <g transform="translate(900 190) scale(1.32)">
            <g className="home-bob" dangerouslySetInnerHTML={{ __html: RUN }} />
          </g>
        </svg>

        <div className="home-foot">
          <div className="home-cta">
            <button type="button" className="home-watch" onClick={watch}>
              Watch live
            </button>
            <p className="home-lede">Follow the match ball by ball, call the next over, and ask it anything.</p>
          </div>
          <LiveChip />
        </div>
      </section>

      <div className="home-panels">
        {PANELS.map((p) => (
          <section key={p.n} className="home-panel" data-tone={p.tone}>
            <div className="home-num" aria-hidden="true" style={{ fontStretch: p.stretch }}>
              {p.n}
            </div>
            <svg className="home-thread" aria-hidden="true" viewBox="0 0 390 560" preserveAspectRatio="none">
              <path className="home-thr" d={p.path} pathLength="1" fill="none" stroke="var(--red)" strokeWidth="8" />
            </svg>
            <div className="home-copy">
              <h2>
                <span className="sr-only">{p.say} </span>
                {p.title}
              </h2>
              <p>{p.text}</p>
            </div>
          </section>
        ))}
      </div>

      <section className="home-on">
        <svg className="home-on-art home-on-art--phone" aria-hidden="true" viewBox="0 0 390 740" preserveAspectRatio="xMidYMin meet">
          <text x="-4" y="196" textLength="398" lengthAdjust="spacingAndGlyphs" style={{ ...BIG, fontSize: 216, fontStretch: '70%' }} fill="var(--ink)">IT’S ON</text>
          <g transform="translate(0 122)">
            <g className="home-bob" dangerouslySetInnerHTML={{ __html: BAT }} />
          </g>
        </svg>
        <svg className="home-on-art home-on-art--laptop" aria-hidden="true" viewBox="0 0 1440 520" preserveAspectRatio="xMidYMid meet">
          <text x="40" y="290" textLength="800" lengthAdjust="spacingAndGlyphs" style={{ ...BIG, fontSize: 330, fontStretch: '75%' }} fill="var(--ink)">IT’S ON</text>
          <g transform="translate(900 22) scale(1.25)">
            <g className="home-bob" dangerouslySetInnerHTML={{ __html: BAT }} />
          </g>
        </svg>
        <div className="home-on-copy">
          <p>The match never stops, and the chat is open. Step in at any ball.</p>
          <div className="home-on-buttons">
            <button type="button" className="home-watch home-watch--ink" onClick={watch}>
              Watch live
            </button>
            {!user && (
              <button type="button" className="home-create" onClick={() => join('signup')}>
                Create account
              </button>
            )}
          </div>
        </div>
      </section>

      {/* phone only: always in reach, above the safe area */}
      <div className="home-bar">
        <button type="button" className="home-watch" onClick={watch}>
          Watch live
        </button>
      </div>
    </div>
  );
}
