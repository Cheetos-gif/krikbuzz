# Home page for Krikbuzz Live

Build a home page that people land on the first time they open the site. The design is final: match `home-phone.png` (390px) and `home-laptop.png` (1440px). The two `*-source.html` files hold exact sizes, SVG paths and keyframes. They will not run on their own: copy values, not structure. Ignore the lime "51/2" screen at the end of the laptop source: it only stands in for the opening the app already has. Use the tokens, font and motion rules already in the app.

## Rules

- Website only (`web/`). Do not change `server/`, `liveStore.js`, `auth.js`, `api.js`, `config.js` or `speech.js`. No new dependencies. No real Groq calls.
- Branch `redesign`, small commits, after the laptop fix is committed. Do not push or merge until I say so.
- Never show a sample score. "Mavericks 51/2" in the pictures stands for the real live score.

## The page, top to bottom

One component, `views/HomeView.jsx`, and one stylesheet, `styles/home.css`.

1. **Hero** (ink background): brand, Sign in button, giant "NEVER MISS A BALL", running mascot, red line that draws in once, one sentence, live score chip, "Watch live".
   - The headline is one real `<h1>`; the giant lettering is inline SVG text, hidden from screen readers.
   - The chip shows the real batting team, score and overs from the store. Hide it until there is data, and do not say "Live" when the connection is not live.
2. **Three panels:** 2.5 (seconds between balls), 10 (points for a right call), 0 (made-up numbers). Stacked on phones, three columns from 1000px. The numerals grow and the line draws with the same scroll animation as the over chapters.
3. **"IT'S ON"** (red): batting mascot, one sentence, "Create account".

On phones "Watch live" stays fixed at the bottom, above the safe area. On laptops it is in the hero and again in the last section. At 1366x650 the headline, the mascot and "Watch live" must all fit on the first screen: size the hero from the height as well as the width.

Put `mascot-run.svg` and `mascot-bat.svg` in `web/src/assets/` and draw them inline, as `Mascot.jsx` does.

## How it fits the app

- Add a `home` screen to `lib/route.js` at `#/home`, with the title "Krikbuzz Live".
- Show it only when the address has no `#` part and this browser has not seen it (`localStorage` key `krikbuzz.home.seen`, set when the fan leaves the page). Links to `#/match`, `#/predict`, `#/chat` and `#/ask` skip it. If storage is blocked, the page still works.
- On later visits the app opens on Match. Tapping "Krikbuzz" in the Match header opens Home, so make it a real button.
- On Home, hide the tab bar, pinned bar, Match header and notices. The live connection still starts at once, so the match is ready when they tap.
- **"Watch live"** goes to Match and the existing lime opening plays. Two traps:
  - `App.jsx` decides the opening once, as soon as there is data. It must wait until the fan is on Match, or Home will use it up.
  - Any scroll closes the opening, and changing screen calls `scrollTo`. That must not skip it.
- **"Sign in"** and **"Create account"** open the account page in the right mode. Afterwards go to Match, not back to Home. Closing it without signing in returns to Home.
- Reduced motion: no line drawing, bobbing or growing numerals.

## Check before you show me

- Tests for: first visit, later visit, a direct link to Predict, storage blocked, the opening playing after "Watch live", and where sign in returns to. All existing tests and the production build pass.
- Screenshots next to the pictures at 360, 390, 1366x650 and 1440x900. Nothing cut off, no sideways scrolling.
- Keyboard: Tab reaches every button in order with a visible focus ring.

Then stop, show me the screenshots and say plainly what is not done or not tested.
