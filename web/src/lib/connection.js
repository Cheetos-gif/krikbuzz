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
