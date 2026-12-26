import { Activity, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Opening } from './components/Opening.jsx';
import { PinnedBar } from './components/PinnedBar.jsx';
import { PredictionSync } from './components/PredictionSync.jsx';
import { ConnectionBadge, ErrorState, Skeleton } from './components/ui.jsx';
import { TabBar } from './components/TabBar.jsx';
import { auth as authStore } from './lib/auth.js';
import { isStale, useEverLive } from './lib/connection.js';
import { overBalls } from './lib/format.js';
import { live } from './lib/liveStore.js';
import { SEEN_KEY, shouldOpen } from './lib/opening.js';
import { router, titleFor } from './lib/route.js';
import { useAuth, useLive, useRoute } from './lib/useStore.js';
import { AccountView } from './views/AccountView.jsx';
import { HomeView } from './views/HomeView.jsx';
import { AskView } from './views/AskView.jsx';
import { ChatView } from './views/ChatView.jsx';
import { MatchView } from './views/MatchView.jsx';
import { PredictView } from './views/PredictView.jsx';

const goAccount = () => router.navigate('account');
const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const scrollMatchToTop = () => window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });

// Tapping the pinned bar goes back to the top of Match, wherever you are.
function backToScore() {
  router.resetScroll('match'); // so arriving from another tab starts at the top, not where Match was left
  if (!router.navigate('match')) scrollMatchToTop();
}

// The pinned bar needs the newest ball, so it reads the balls itself. That keeps the app shell, which only reads
// the connection and notices, from re-rendering on every ball.
function PinnedScore({ shown, stale }) {
  const balls = useLive((s) => s.balls);
  const last = balls.at(-1);
  return <PinnedBar last={last} chips={overBalls(balls)} shown={shown} stale={stale} onClick={backToScore} />;
}

// The app shell. It reads only the few things it shows itself (connection status, notices), each through its
// own selector, so a new ball does not re-render it. Every screen reads its own data.
export default function App() {
  const status = useLive((s) => s.status);
  const error = useLive((s) => s.error);
  const notice = useLive((s) => s.notice);
  const offlineSince = useLive((s) => s.offlineSince);
  const hasMatch = useLive((s) => Boolean(s.match));
  const hasBalls = useLive((s) => s.balls.length > 0);
  const auth = useAuth();
  const view = useRoute();
  // Signed in, Account is a sheet over the screen the fan came from, so that screen stays on show behind it. Signed
  // out, Account is a full-screen sign in and covers everything. `shown` is the screen drawn underneath.
  const shown = view === 'account' && auth.user ? router.returnTo() : view;
  const everLive = useEverLive(status);
  const mainRef = useRef(null);
  const firstRender = useRef(true);
  // Is the big score card on Match in view? When it is not, the pinned bar slides in.
  const [cardInView, setCardInView] = useState(true);
  const onScoreVisibility = useCallback((visible) => setCardInView(visible), []);

  // One connection for the whole app, closed when the page goes away.
  useEffect(() => {
    live.start();
    return () => live.stop();
  }, []);

  // Each screen has its own title, so the browser's history, tab list and screen readers can tell them apart.
  useEffect(() => {
    document.title = titleFor(view);
  }, [view]);

  // All screens share one page scroll. Put back how far this screen was scrolled when the fan left it (the
  // router wrote that down at the moment the address changed). A screen never visited starts at the top.
  useLayoutEffect(() => {
    // The Account sheet sits over its screen, which is already where the fan left it: do not move the page.
    if (!firstRender.current && view !== 'account') window.scrollTo(0, router.scrollOf(view));
  }, [view]);

  // When the screen changes, move focus to the page so a keyboard or screen-reader user starts at the top of the
  // new content instead of being left on a button that is no longer there. preventScroll: the scroll position
  // is restored above, and focusing must not undo it.
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    mainRef.current?.focus({ preventScroll: true });
  }, [view]);

  const ready = hasMatch && status !== 'loading';
  // The opening is decided once, the first time the page has real balls to show. It is drawn OVER the live page, which
  // is already rendering and updating underneath, so it never delays the score.
  const [opening, setOpening] = useState('idle'); // idle | show | skip
  // It waits while Home is showing: the opening belongs to Match, so Home must not use it up.
  if (opening === 'idle' && ready && hasBalls && view !== 'home') {
    let seen = false;
    try {
      seen = Boolean(sessionStorage.getItem(SEEN_KEY));
    } catch {
      /* storage blocked: treat as not seen */
    }
    setOpening(shouldOpen({ view, status, seen, reducedMotion: Boolean(prefersReducedMotion()), hasBalls }) ? 'show' : 'skip');
  }
  const closeOpening = useCallback(() => setOpening('skip'), []);
  const stale = isStale(status, everLive);
  const onHome = view === 'home';
  const onTab = shown === 'predict' || shown === 'chat' || shown === 'ask';
  // Match shows the pinned bar once the score card is scrolled away. The other three tabs always show it.
  const pinnedShown = hasBalls && ((shown === 'match' && !cardInView) || onTab);

  // Tapping the tab you are on scrolls Match back to the top. Any other tab changes the address.
  const select = (id) => {
    if (id !== view) router.navigate(id);
    else if (id === 'match') scrollMatchToTop();
  };

  // Every screen stays mounted and only the current one is shown, so nothing a fan was doing is lost when
  // they switch: a half-typed message, a chosen range, the Ask answers. A hidden screen is out of the page and
  // out of the keyboard order, and React runs its effect cleanups, which is what stops the microphone.
  const panel = (id, content) => (
    <Activity mode={shown === id || (id === 'account' && view === 'account') ? 'visible' : 'hidden'}>
      <div className="panel" data-view={id}>
        {content}
      </div>
    </Activity>
  );

  return (
    <div className="app" data-pinned={onTab && hasBalls ? '' : undefined} data-account={view === 'account' ? '' : undefined}>
      <a
        className="skip-link"
        href="#content"
        onClick={(e) => {
          e.preventDefault(); // a real navigation would change the address, and the address is the screen
          mainRef.current?.focus();
        }}
      >
        Skip to content
      </a>
      {ready && <PredictionSync token={auth.token} />}
      {!onHome && <PinnedScore shown={pinnedShown} stale={stale} />}
      {opening === 'show' && <Opening onDone={closeOpening} />}
      {shown === 'match' && (
        <header className="topbar">
          <button type="button" className="brand" onClick={() => router.navigate('home')}>
            Krikbuzz
          </button>
          <ConnectionBadge status={status} everLive={everLive} />
          <button type="button" className="btn secondary account" onClick={goAccount} aria-label={auth.user ? `Account: ${auth.user.name}` : 'Sign in'}>
            {auth.user ? auth.user.name.split(' ')[0] : 'Sign in'}
          </button>
        </header>
      )}

      <main id="content" ref={mainRef} tabIndex={-1}>
        {!onHome && onTab && status !== 'live' && (
          <div className="status-row">
            <ConnectionBadge status={status} everLive={everLive} />
          </div>
        )}
        {!onHome && auth.expired && view !== 'account' && (
          <div className="notice" data-tone="bad" role="alert">
            <p>Your session expired. Please sign in again.</p>
            <button
              type="button"
              className="chip"
              onClick={() => {
                authStore.dismissExpired();
                goAccount();
              }}
            >
              Sign in
            </button>
          </div>
        )}
        {!onHome && notice && (
          <p className="notice" data-tone="good" role="status">
            {notice}
          </p>
        )}
        {!onHome && status === 'offline' && (
          <p className="notice" data-tone="quiet" role="status">
            <span>
              You're offline. This is the score as of{' '}
              <time dateTime={new Date(offlineSince).toISOString()}>{new Date(offlineSince).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>. It updates by itself when you're back.
            </span>
          </p>
        )}
        {!onHome && status === 'error' && <ErrorState message={error} onRetry={live.retry} />}
        {!onHome && status === 'loading' && !hasMatch && <Skeleton lines={4} label="Loading the match" />}

        {panel('home', <HomeView user={auth.user} watch={() => router.navigate('match')} join={(mode) => router.navigate('account', `?mode=${mode}`)} />)}
        {panel('match', ready && <MatchView auth={auth} goAccount={goAccount} live={live} stale={stale} onScoreVisibility={onScoreVisibility} />)}
        {panel('predict', ready && <PredictView auth={auth} live={live} goAccount={goAccount} />)}
        {panel('chat', ready && <ChatView auth={auth} live={live} goAccount={goAccount} />)}
        {panel('ask', <AskView auth={auth} />)}
        {panel(
          'account',
          <AccountView
            auth={auth}
            authStore={authStore}
            onDone={() => router.navigate(router.returnTo())}
            // After signing in from the home page the fan goes to Match, not back to Home. Closing without signing in goes back.
            onSignedIn={() => router.navigate(router.returnTo() === 'home' ? 'match' : router.returnTo())}
            modeHint={view === 'account' ? new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('mode') : null}
            openKey={view === 'account' ? window.location.hash : ''}
          />,
        )}
      </main>

      {!onHome && <TabBar view={shown} onSelect={select} inert={view === 'account'} />}
    </div>
  );
}
