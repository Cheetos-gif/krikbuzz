import { describe, expect, it, vi } from 'vitest';
import { createRouter, hashFor, parseHash, titleFor } from '../lib/route.js';

// A tiny stand-in for `window`: setting location.hash fires "hashchange" a moment later, like a browser.
function fakeWindow(initialHash = '') {
  const listeners = new Set();
  const win = {
    scrollY: 0,
    addEventListener: (type, fn) => type === 'hashchange' && listeners.add(fn),
    removeEventListener: (type, fn) => type === 'hashchange' && listeners.delete(fn),
    listenerCount: () => listeners.size,
    fire: () => [...listeners].forEach((fn) => fn()),
  };
  let hash = initialHash;
  win.location = {
    get hash() {
      return hash;
    },
    set hash(value) {
      hash = value;
      queueMicrotask(win.fire);
    },
  };
  win.setHashFromOutside = (value) => {
    hash = value; // what the Back button does: the address changes, then the event fires
    win.fire();
  };
  return win;
}
const tick = () => new Promise((resolve) => queueMicrotask(resolve));

describe('addresses', () => {
  it('reads the screen from the hash, and falls back to Match for anything unknown', () => {
    expect(parseHash('#/predict')).toBe('predict');
    expect(parseHash('#/chat')).toBe('chat');
    expect(parseHash('#/ask')).toBe('ask');
    expect(parseHash('#/account')).toBe('account');
    expect(parseHash('')).toBe('match');
    expect(parseHash('#')).toBe('match');
    expect(parseHash('#/nowhere')).toBe('match');
    expect(parseHash('#/predict?x=1')).toBe('predict');
  });

  it('writes the hash back the same way', () => {
    for (const view of ['match', 'predict', 'chat', 'ask', 'account']) expect(parseHash(hashFor(view))).toBe(view);
  });

  it('gives every screen its own page title', () => {
    const titles = ['match', 'predict', 'chat', 'ask', 'account'].map(titleFor);
    expect(new Set(titles).size).toBe(5);
    for (const t of titles) expect(t).toMatch(/Krikbuzz Live$/);
  });
});

describe('router', () => {
  it('starts on the screen named in the address, so a shared link opens the right tab', () => {
    expect(createRouter({ win: fakeWindow('#/chat') }).getSnapshot()).toBe('chat');
    expect(createRouter({ win: fakeWindow('') }).getSnapshot()).toBe('match');
  });

  it('navigating changes the address, and the screen follows the event', async () => {
    const win = fakeWindow();
    const router = createRouter({ win });
    const seen = vi.fn();
    router.subscribe(seen);
    router.navigate('predict');
    expect(win.location.hash).toBe('#/predict');
    await tick();
    expect(router.getSnapshot()).toBe('predict');
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it('follows the Back button, because it only listens to the address', () => {
    const win = fakeWindow('#/predict');
    const router = createRouter({ win });
    router.subscribe(() => {});
    win.setHashFromOutside('#/match');
    expect(router.getSnapshot()).toBe('match');
  });

  it('does not add a history entry for the screen you are already on', () => {
    const win = fakeWindow('#/ask');
    const router = createRouter({ win });
    router.subscribe(() => {});
    expect(router.navigate('ask')).toBe(false);
    expect(win.location.hash).toBe('#/ask');
  });

  it('takes over scroll restoration, so the browser does not move the page before the router has noted its position', () => {
    const history = { scrollRestoration: 'auto' };
    createRouter({ win: { ...fakeWindow(), history } });
    expect(history.scrollRestoration).toBe('manual');
  });

  it('leaves the screen alone for an in-page link such as the skip link (#content)', () => {
    const win = fakeWindow('#/chat');
    const router = createRouter({ win });
    router.subscribe(() => {});
    win.setHashFromOutside('#content');
    expect(router.getSnapshot()).toBe('chat');
  });

  it('treats an empty address as Match, so Back to the first page lands on Match', () => {
    const win = fakeWindow('#/predict');
    const router = createRouter({ win });
    router.subscribe(() => {});
    win.setHashFromOutside('');
    expect(router.getSnapshot()).toBe('match');
  });

  it('remembers where each screen was scrolled to, and returns it when you come back', () => {
    const win = fakeWindow();
    const router = createRouter({ win });
    router.subscribe(() => {});
    win.scrollY = 640; // reading the feed on Match
    win.setHashFromOutside('#/chat');
    win.scrollY = 0;
    win.setHashFromOutside('#/predict');
    win.scrollY = 120;
    win.setHashFromOutside('#/match');
    expect(router.scrollOf('match')).toBe(640);
    expect(router.scrollOf('chat')).toBe(0);
    expect(router.scrollOf('predict')).toBe(120);
    win.scrollY = 300; // back on Match, scrolled a little further, then off to Chat again
    win.setHashFromOutside('#/chat');
    expect(router.scrollOf('match')).toBe(300); // the newest position wins
    expect(router.scrollOf('ask')).toBe(0); // a screen never visited starts at the top
  });

  it('remembers which screen Account was opened from, so signing in returns the fan there', () => {
    const win = fakeWindow();
    const router = createRouter({ win });
    router.subscribe(() => {});
    expect(router.returnTo()).toBe('match'); // nothing opened yet
    win.setHashFromOutside('#/predict');
    win.setHashFromOutside('#/account');
    expect(router.returnTo()).toBe('predict');
    win.setHashFromOutside('#/chat');
    win.setHashFromOutside('#/account');
    expect(router.returnTo()).toBe('chat'); // the newest visit wins
  });

  it('goes to Match when the account address was typed in or reloaded, because nothing came before it', () => {
    const win = fakeWindow('#/account');
    const router = createRouter({ win });
    expect(router.getSnapshot()).toBe('account');
    expect(router.returnTo()).toBe('match');
  });

  it('resetScroll makes the next visit to a screen start at its top', () => {
    const win = fakeWindow();
    const router = createRouter({ win });
    router.subscribe(() => {});
    win.scrollY = 500;
    win.setHashFromOutside('#/chat');
    expect(router.scrollOf('match')).toBe(500);
    router.resetScroll('match');
    expect(router.scrollOf('match')).toBe(0);
  });

  it('only listens to the window while somebody is subscribed', () => {
    const win = fakeWindow();
    const router = createRouter({ win });
    expect(win.listenerCount()).toBe(0);
    const stop = router.subscribe(() => {});
    expect(win.listenerCount()).toBe(1);
    stop();
    expect(win.listenerCount()).toBe(0);
  });
});
