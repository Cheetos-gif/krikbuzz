import { useSyncExternalStore } from 'react';
import { auth } from './auth.js';
import { live } from './liveStore.js';
import { predictions } from './predictions.js';
import { router } from './route.js';

// Read a store that lives outside React. useSyncExternalStore keeps it correct under concurrent rendering.
export const useStore = (store) => useSyncExternalStore(store.subscribe, store.getSnapshot);

// Read ONE PART of a store. The component re-renders only when that part changes. The selector must return
// something that stays the same object until it really changes: a slice of the state (s.chat), a flag, or a
// number. Both external stores replace only the parts that change, so s.chat stays the same array across a ball.
// Never build a new array or object inside the selector: derive it afterwards with useMemo.
export const useSelect = (store, select) => useSyncExternalStore(store.subscribe, () => select(store.getSnapshot()));

export const useLive = (select) => useSelect(live, select);
export const useAuth = () => useStore(auth);
export const useRoute = () => useStore(router);
export const usePredictions = (select) => useSelect(predictions, select);
