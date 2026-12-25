import { Activity, useEffect, useLayoutEffect, useRef } from 'react';
import { ConnectionBadge, ErrorState, Skeleton } from './components/ui.jsx';
import { TabBar } from './components/TabBar.jsx';
import { auth as authStore } from './lib/auth.js';
import { useEverLive } from './lib/connection.js';
import { live } from './lib/liveStore.js';
import { router, titleFor } from './lib/route.js';
import { useAuth, useLive, useRoute } from './lib/useStore.js';
import { AccountView } from './views/AccountView.jsx';
import { AskView } from './views/AskView.jsx';
import { ChatView } from './views/ChatView.jsx';
import { MatchView } from './views/MatchView.jsx';
import { PredictView } from './views/PredictView.jsx';

const goAccount = () => router.navigate('account');

// The app shell. It reads only the few things it shows itself (connection status, notices), each through its
// own selector, so a new ball does not re-render it. Every screen reads its own data.
export default function App() {
  const status = useLive((s) => s.status);
  const error = useLive((s) => s.error);
  const notice = useLive((s) => s.notice);
  const offlineSince = useLive((s) => s.offlineSince);
  const hasMatch = useLive((s) => Boolean(s.match));
  const auth = useAuth();
  const view = useRoute();
  const everLive = useEverLive(status);
  const mainRef = useRef(null);
  const firstRender = useRef(true);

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
    if (!firstRender.current) window.scrollTo(0, router.scrollOf(view));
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

  // Tapping the tab you are on scrolls Match back to the top. Any other tab changes the address.
  const select = (id) => {
    if (id !== view) {
      router.navigate(id);
    } else if (id === 'match') {
      const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      window.scrollTo({ top: 0, behavior: reduced ? 'auto' : 'smooth' });
    }
  };

  // Every screen stays mounted and only the current one is shown, so nothing a fan was doing is lost when
  // they switch: a half-typed message, a chosen range, the Ask answers. A hidden screen is out of the page and
  // out of the keyboard order, and React runs its effect cleanups, which is what stops the microphone.
  const panel = (id, content) => (
    <Activity mode={view === id ? 'visible' : 'hidden'}>
      <div className="panel" data-view={id}>
        {content}
      </div>
    </Activity>
  );

  return (
    <div className="app">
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
      <header className="topbar">
        <p className="brand">Krikbuzz</p>
        <ConnectionBadge status={status} everLive={everLive} />
        <button type="button" className="btn secondary account" onClick={goAccount} aria-label={auth.user ? `Account: ${auth.user.name}` : 'Sign in'}>
          {auth.user ? auth.user.name.split(' ')[0] : 'Sign in'}
        </button>
      </header>

      <main id="content" ref={mainRef} tabIndex={-1}>
        {auth.expired && (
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
        {notice && (
          <p className="notice" data-tone="good" role="status">
            {notice}
          </p>
        )}
        {status === 'offline' && (
          <p className="notice" data-tone="quiet" role="status">
            <span>
              You're offline. This is the score as of{' '}
              <time dateTime={new Date(offlineSince).toISOString()}>{new Date(offlineSince).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>. It updates by itself when you're back.
            </span>
          </p>
        )}
        {status === 'error' && <ErrorState message={error} onRetry={live.retry} />}
        {status === 'loading' && !hasMatch && <Skeleton lines={4} label="Loading the match" />}

        {panel('match', ready && <MatchView />)}
        {panel('predict', ready && <PredictView auth={auth} live={live} goAccount={goAccount} />)}
        {panel('chat', ready && <ChatView auth={auth} live={live} goAccount={goAccount} />)}
        {panel('ask', <AskView auth={auth} />)}
        {panel('account', <AccountView auth={auth} authStore={authStore} onDone={() => router.navigate('match')} />)}
      </main>

      <TabBar view={view} onSelect={select} />
    </div>
  );
}
