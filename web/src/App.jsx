import { useEffect, useRef, useState } from 'react';
import { ConnectionBadge, ErrorState, Icon, Skeleton } from './components/ui.jsx';
import { auth as authStore } from './lib/auth.js';
import { live } from './lib/liveStore.js';
import { useAuth, useStore } from './lib/useStore.js';
import { AccountView } from './views/AccountView.jsx';
import { AskView } from './views/AskView.jsx';
import { ChatView } from './views/ChatView.jsx';
import { MatchView } from './views/MatchView.jsx';
import { PredictView } from './views/PredictView.jsx';

const TABS = [
  { id: 'match', label: 'Match', icon: Icon.match },
  { id: 'predict', label: 'Predict', icon: Icon.predict },
  { id: 'chat', label: 'Chat', icon: Icon.chat },
  { id: 'ask', label: 'Ask', icon: Icon.ask },
];

export default function App() {
  const snap = useStore(live);
  const auth = useAuth();
  const [view, setView] = useState('match');
  const mainRef = useRef(null);
  const firstRender = useRef(true);

  // One connection for the whole app, closed when the page goes away.
  useEffect(() => {
    live.start();
    return () => live.stop();
  }, []);

  // When the view changes, move focus to the page so a keyboard or screen-reader user starts at the top
  // of the new content instead of being left on a button that is no longer on screen.
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    mainRef.current?.focus();
  }, [view]);

  const ready = snap.match && snap.status !== 'loading';

  return (
    <div className="app">
      <a className="skip-link" href="#content" onClick={() => mainRef.current?.focus()}>
        Skip to content
      </a>
      <header className="topbar">
        <p className="brand">
          Krik<span>buzz</span> Live
        </p>
        <ConnectionBadge status={snap.status} />
        <button type="button" className="btn secondary" onClick={() => setView('account')} aria-label={auth.user ? `Account: ${auth.user.name}` : 'Sign in'}>
          {auth.user ? auth.user.name.split(' ')[0] : 'Sign in'}
        </button>
      </header>

      <main id="content" ref={mainRef} tabIndex={-1}>
        {auth.expired && (
          <div className="notice" role="alert">
            <p>Your session expired. Please sign in again.</p>
            <button
              type="button"
              className="chip"
              onClick={() => {
                authStore.dismissExpired();
                setView('account');
              }}
            >
              Sign in
            </button>
          </div>
        )}
        {snap.notice && (
          <p className="notice" role="status">
            {snap.notice}
          </p>
        )}
        {snap.status === 'offline' && (
          <p className="notice" role="status">
            You are offline. This is the scorecard as of{' '}
            <time dateTime={new Date(snap.offlineSince).toISOString()}>
              {new Date(snap.offlineSince).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
            </time>
            . It will update by itself when you are back online.
          </p>
        )}
        {snap.status === 'error' && <ErrorState message={snap.error} onRetry={live.retry} />}
        {snap.status === 'loading' && !snap.match && <Skeleton lines={4} label="Loading the match" />}
        {ready && view === 'match' && <MatchView snap={snap} />}
        {ready && view === 'predict' && <PredictView snap={snap} auth={auth} live={live} goAccount={() => setView('account')} />}
        {ready && view === 'chat' && <ChatView snap={snap} auth={auth} live={live} goAccount={() => setView('account')} />}
        {view === 'ask' && <AskView auth={auth} />}
        {view === 'account' && <AccountView auth={auth} authStore={authStore} onDone={() => setView('match')} />}
      </main>

      <nav className="bottom-nav" aria-label="Sections">
        {TABS.map((t) => (
          <button key={t.id} type="button" aria-current={view === t.id ? 'page' : undefined} onClick={() => setView(t.id)}>
            {t.icon}
            {t.label}
          </button>
        ))}
      </nav>
    </div>
  );
}
