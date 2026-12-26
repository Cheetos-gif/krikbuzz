import { useEffect } from 'react';
import { predictions } from '../lib/predictions.js';
import { useLive } from '../lib/useStore.js';

// Renders nothing. It keeps the shared predictions store in step with the fan: loaded when they sign in, cleared when
// they sign out, and reloaded whenever new standings arrive (an over was just scored) or the innings changes.
// Both the Match tab's quick prediction and the Predict tab read the store, so neither has to fetch on its own.
export function PredictionSync({ token }) {
  const leaderboard = useLive((s) => s.leaderboard);
  const innings = useLive((s) => s.balls.at(-1)?.innings);
  useEffect(() => {
    predictions.load(token);
  }, [token, leaderboard, innings]);
  return null;
}
