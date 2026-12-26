// Holding the feed still while someone reads it.
// New balls are added at the TOP of the feed, which pushes everything under it down. A fan who has scrolled into the
// feed to read must not have the page move under them (Safari has no scroll anchoring to hide it). So while they are
// reading, the list stays as it was and only a count of what they are missing changes.
//
//   held:     the balls as they were when reading began, or null when not holding
//   balls:    the newest balls from the store
//   reading:  is the fan reading down in the feed?
// Returns what to hold next, which balls to draw and how many newer balls are waiting.
export function holdFeed(held, balls, reading) {
  if (!reading) return { held: null, shown: balls, waiting: 0 };
  const kept = held ?? balls;
  const lastSeq = kept.at(-1)?.seq ?? -1;
  let waiting = 0;
  for (let i = balls.length - 1; i >= 0 && balls[i].seq > lastSeq; i--) waiting++;
  return { held: kept, shown: kept, waiting };
}

// "3 new balls", "1 new ball".
export const waitingText = (n) => `${n} new ball${n === 1 ? '' : 's'}`;
