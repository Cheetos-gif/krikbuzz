// The opening: a full-screen poster that shrinks into the score card. It is only decoration drawn OVER the page: the live
// page below is already loaded and updating, so the opening can never delay the score. Rules (DESIGN.md section 10):
//   - once per browser session, after the first snapshot has loaded
//   - not when the connection is offline or in error, not when the page opens on another tab, not with reduced motion
export const SEEN_KEY = 'krikbuzz.opening.seen';

export function shouldOpen({ view, status, seen, reducedMotion, hasBalls }) {
  if (seen || reducedMotion || !hasBalls) return false;
  if (view !== 'match') return false;
  return status !== 'offline' && status !== 'error' && status !== 'loading';
}

// Timeline in ms. The line draws for DRAW_MS, then the poster closes for CLOSE_MS: 2.12 s, under the 2.5 s limit.
export const DRAW_MS = 1500;
export const CLOSE_MS = 620;

// Giant numerals are 418px on a 390px phone (107% of the width); three-digit runs and ten wickets use less so they fit.
export const runsSize = (runs) => (runs >= 100 ? 69.7 : 107.2);
export const wicketsSize = (wickets) => (wickets > 9 ? 59 : 107.2);

// "Mumbai Mavericks" v "Chennai Chargers" -> "Mavericks v Chargers", the short form in the poster.
export const shortTeam = (name) => String(name ?? '').trim().split(/\s+/).at(-1);

// The counter climbs to the number of balls really loaded for this innings, in about 25 steps.
export const nextCaught = (caught, total) => Math.min(total, caught + Math.max(1, Math.ceil(total / 25)));
