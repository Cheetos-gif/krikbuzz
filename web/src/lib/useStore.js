import { useSyncExternalStore } from 'react';
import { auth } from './auth.js';

// Read a store that lives outside React. useSyncExternalStore keeps it correct under concurrent rendering.
export const useStore = (store) => useSyncExternalStore(store.subscribe, store.getSnapshot);
export const useAuth = () => useStore(auth);
