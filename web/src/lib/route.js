// Which screen is showing, kept in the address (#/predict) so the Back button, a shared link and a reload all
// work. Framework-free, like the other two stores: React reads it with useSyncExternalStore.
//
// The router also remembers how far each screen was scrolled. All screens share ONE page scroll, so when a fan
// leaves a screen its scroll position is written down at the moment the address changes (before the page
// re-renders), and the app puts it back when they return.

export const VIEWS = ['match', 'predict', 'chat', 'ask', 'account', 'home'];

// The home page is shown to a browser that has not seen it, when the address has no # part. The key is written when the fan
// leaves the page. If storage is blocked the page still works: it just shows again on the next visit.
export const HOME_SEEN_KEY = 'krikbuzz.home.seen';

const TITLES = {
  match: 'Match',
  predict: 'Predict',
  chat: 'Chat',
  ask: 'Ask',
  account: 'Account',
  home: null,
};

const nameOf = (hash) => String(hash).replace(/^#\/?/, '').split(/[?/]/)[0];

export const parseHash = (hash = '') => (VIEWS.includes(nameOf(hash)) ? nameOf(hash) : 'match');

export const hashFor = (view) => `#/${view}`;

export const titleFor = (view) => (view === 'home' ? 'Krikbuzz Live' : `${TITLES[view] ?? TITLES.match} · Krikbuzz Live`);

// An empty hash is the first page the fan landed on (Match), for example after pressing Back all the way. A hash
// that names something else, such as an in-page link like #content, is not a screen change and is left alone.
const isScreenHash = (hash = '') => hash === '' || hash === '#' || VIEWS.includes(nameOf(hash));

export function createRouter({ win = globalThis.window, storage } = {}) {
  const store = storage ?? (() => { try { return win?.localStorage; } catch { return undefined; } })();
  const homeSeen = () => { try { return Boolean(store?.getItem(HOME_SEEN_KEY)); } catch { return false; } };
  const markHomeSeen = () => { try { store?.setItem(HOME_SEEN_KEY, '1'); } catch { /* blocked: Home shows again next time */ } };
  const startHash = win?.location?.hash ?? '';
  // Home only for a first visit with no # part. A link to #/predict, #/match and so on skips it.
  let view = (startHash === '' || startHash === '#') && !homeSeen() ? 'home' : parseHash(startHash);
  // By default the browser puts the page back where it was on Back and Forward, and it does that BEFORE the
  // hashchange event, so the router would note the wrong position. The router does this job itself.
  if (win?.history && 'scrollRestoration' in win.history) win.history.scrollRestoration = 'manual';
  const scrolls = {};
  const listeners = new Set();
  // The screen the fan was on when they opened Account (sign in, or the account sheet). After signing in or closing it
  // they go back there, to the same Predict range or half-typed chat message, because every screen stays mounted.
  let cameFrom = null;

  // Fires for a click on a tab AND for the Back button: both only change the address.
  const onHashChange = () => {
    if (!isScreenHash(win.location.hash)) return;
    const next = parseHash(win.location.hash);
    if (next === view) return;
    scrolls[view] = win.scrollY ?? 0; // still the old screen's position: React has not re-rendered yet
    if (view === 'home') markHomeSeen(); // the fan has left the home page
    if (next === 'account') cameFrom = view;
    view = next;
    listeners.forEach((l) => l());
  };

  return {
    getSnapshot: () => view,
    subscribe(listener) {
      if (listeners.size === 0) win?.addEventListener('hashchange', onHashChange);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) win?.removeEventListener('hashchange', onHashChange);
      };
    },
    // Returns false when you are already there (no new history entry for the same screen).
    // `suffix` is an optional "?mode=signup" after the screen name, for example to open Account in the right mode.
    navigate(next, suffix = '') {
      if (next === view) return false;
      win.location.hash = hashFor(next) + suffix;
      return true;
    },
    scrollOf: (name) => scrolls[name] ?? 0,
    // Where to go when Account is done: the screen it was opened from, or Match if the address was typed in.
    returnTo: () => cameFrom ?? 'match',
    // Forget where a screen was scrolled, so the next visit starts at its top (used by "back to the score").
    resetScroll(name) {
      delete scrolls[name];
    },
  };
}

export const router = createRouter();
