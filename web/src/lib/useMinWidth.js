import { useSyncExternalStore } from 'react';

// Is the window at least `px` wide? Used to render the wide layout's shared live panel ONCE, instead of hiding a copy with
// CSS (a hidden copy would still be in the page: duplicate ids, duplicate work on every ball). Below the width the phone
// layout is drawn exactly as before. Safe where matchMedia does not exist (tests): the answer is "no".
export function useMinWidth(px) {
  const query = `(min-width: ${px}px)`;
  return useSyncExternalStore(
    (onChange) => {
      const mq = globalThis.matchMedia?.(query);
      mq?.addEventListener?.('change', onChange);
      return () => mq?.removeEventListener?.('change', onChange);
    },
    () => Boolean(globalThis.matchMedia?.(query).matches),
    () => false,
  );
}
