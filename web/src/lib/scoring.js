// The prediction rules, the same as server/src/predictions.js. The server is the judge: it scores every over and sends
// the points. These are used only to show a fan how an over turned out in the moment before the server's points arrive,
// and to label a range. If the server's rule ever changes, change it here too.
export const BUCKETS = ['0-5', '6-10', '11+'];
export const POINTS_EXACT = 10;
export const POINTS_NEXT = 3;

export const bucketOf = (runs) => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+');

// Buckets sit on a line: 0-5, 6-10, 11+. "Next to it" is one step along the line.
export function pointsFor(predicted, actualRuns) {
  const distance = Math.abs(BUCKETS.indexOf(predicted) - BUCKETS.indexOf(bucketOf(actualRuns)));
  return distance === 0 ? POINTS_EXACT : distance === 1 ? POINTS_NEXT : 0;
}
