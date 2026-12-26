import { useState } from 'react';

// Words and colour for the connection badge. The store goes loading -> reconnecting -> live on every start,
// because it sets "reconnecting" as soon as the first data is in and before the socket is open. To a person
// that first wait is "connecting", so the badge says that until the app has been live once.
export function badgeFor(status, everLive) {
  if (status === 'live') return { tone: 'live', label: 'Live' };
  if (status === 'loading' || (status === 'reconnecting' && !everLive)) return { tone: 'wait', label: 'Connecting' };
  if (status === 'reconnecting') return { tone: 'wait', label: 'Reconnecting' };
  if (status === 'offline') return { tone: 'off', label: 'Offline' };
  return { tone: 'off', label: 'Cannot connect' };
}

// True from the first moment the connection is live. Kept here in the UI, not in the store.
export function useEverLive(status) {
  const [ever, setEver] = useState(false);
  if (status === 'live' && !ever) setEver(true); // React allows this: it re-renders at once, before painting
  return ever;
}

// Is the score on screen possibly out of date? True when the connection dropped after being live, when the app is
// offline (the score is the saved copy), and on an error. NOT true while loading or on the very first "Connecting":
// that data was fetched a moment ago. A stale score must not look live (the score card and pinned bar turn grey).
export const isStale = (status, everLive) => {
  if (status === 'live' || status === 'loading') return false;
  if (status === 'reconnecting') return everLive;
  return true;
};
