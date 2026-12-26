# Overnight log (26 Dec 2026)

Branch `redesign`, local only. Nothing pushed, deployed or merged. `main` was already merged into `redesign` at the start.

## Before starting

- Committed: Phase 1 and the pure functions for batters, bowler, strike and scorecard (`71164b7`).
- Uncommitted, and good: most of Phase 2 (score card, this over, batters, chase line, pinned bar, quick prediction, AI summary, scorecard sheet, shared predictions store). Web tests 152/152 and the build passed, so it was committed as is.
- Environment problems found, none caused by the code:
  - The local Postgres service (port 5432) is stuck: one `COMMIT` has been waiting on disk I/O for 2 h 48 min, and every write after it hangs. `npm test` in `server/` therefore hangs. I did not restart your service. I started a second Postgres on **port 5433** (data in `G:\cheetos-gif\pgscratch2`, git-ignored via `.git/info/exclude`) and ran everything against it. Stop it with `pg_ctl -D G:/cheetos-gif/pgscratch2/data stop`. Your service needs a restart (admin) or a reboot.
  - `git.exe` processes from earlier hung the same way and still hold `.git/index.lock` (they cannot be killed). I commit with a private index file (`G:\cheetos-gif\gc.sh`) and `core.fsync=none`. After a reboot, `git status` is correct again and the lock goes away. If `git` says `index.lock exists`, that is why.
  - The scratch screenshots in `progress/phase-2/` from the earlier session were replaced by real ones.

## Phase 2: Match

See below. Screenshots: `phase-2/`.

Done: score card (giant runs that tick up, team, innings or "Target 86", overs of 10, run rate or chase line), this-over chips, two batters and bowler live on every ball (worked out from `snap.balls`, strike swaps on odd runs and after the sixth legal ball, "New batter" after a wicket), Full scorecard bottom sheet (native `<dialog>`, Escape and backdrop close it, focus goes back to the button), quick prediction (tap a range, then "Lock in"; "Locks in N balls"), AI/Auto summary, pinned score bar (slides in when the card scrolls away, `inert` while hidden, always shown on the other tabs).

The two fixes you asked for:
- **Score looked live while reconnecting.** After the app has been live once, any non-live state (reconnecting, offline, error) turns the score card and pinned bar grey and adds a "Not live" tag. The first "Connecting" does not (that data was fetched a moment ago). `lib/connection.js` `isStale`, tested. Screenshot `phase-2/06-reconnecting-not-live-360`.
- **"Need 0 from 23 balls".** `lib/chase.js` `chaseLine` never says "need" once the target is reached or the innings is over: it says "Chennai Chargers won by 9 wickets", "Mumbai Mavericks won by 3 runs" or "Match tied". 8 unit tests. Seen live on a fast server (250 ms per ball): the card read "Chennai Chargers won by 9 wickets".

Checked in a real browser (Edge, 390 and 360 px, live balls every 2.5 s, no AI key): no horizontal scroll; at 360 px "Sign in" and "Target 94" wrapped onto two lines, fixed (no-wrap).

Tests: web 152/152, production build OK, server 329/330. The one failure is `commentary.test.js` "over mode: shows the template for every ball at once...": it asserts a ball still has its template line right after the sixth ball, but the fake AI had already replaced it. It is a race in the test that my fast scratch database exposes (not in code I changed). I did not touch it. To check on your normal database after the Postgres restart.

## Recovery (26 Dec, evening)

The laptop shut off during the night. The crash left the `redesign` branch, the `redesign-phase-2` tag and 30 files full of zero bytes. Phase 2 (`22fd946`) was intact in git; the Phase 3 files that were never committed were lost and are rebuilt below. Recovered from the object database, with a full copy first in `G:\cheetos-gif\krikbuzz-backup`. `core.fsync=all` is now set in this repo. Scratch files go in `krikbuzz/.tmp/` (git-ignored), including a throwaway Postgres on port 5433 (`.tmp/pg`).

## Phase 3: Ball by ball

Done: the red line down the left of the feed with a chip for every delivery (fours and sixes lime, wickets red, extras amber-outlined, notable rows bold); over chapters (356 px band, giant over number, the ball's path looping through it, runs, wickets and score at that point, light by default, lime with "+10 points" when the fan called the range right; "+3 points" shows on a light card); a label where an innings or the next match begins; "Commentary on its way…" on the newest ball only; and the hold: once the top of the feed has scrolled off the screen, the list stops changing and a "3 new balls" pill counts what is missing. Tapping it goes to the top and releases the list; scrolling back up releases it too. Reading is detected with one `IntersectionObserver` (no scroll listener).

Choices: a chapter is drawn only when every ball of that over is in memory. Picks are remembered by the feed across innings (`mergePicks`), because the server only lists the current innings. The chapter scroll animation is Phase 6, so chapters are still for now. The new-ball chip pop is in; the SIX/OUT moments are Phase 6.

Checked live in Chrome at 390, 360 and 320 px: balls kept arriving every 2.5 s while the feed was scrolled; the row under the thumb did not move by a pixel and the pill read "3 new balls"; no horizontal scroll. Screenshots in `phase-3/`.

## Phase 4: Predict, Chat and Ask

**Predict.** A light card with the giant over number and the red line behind it. Over buttons (up to three open overs) replace the dropdown, and a dot marks an over you have already picked. Tap a range, then "Lock in 6-10" (two taps). After locking, the pick is shown large with "We score it when the over ends." Signed out, the card says "Sign in to predict". "Right range: 10 points. One range away: 3." shows for everyone. When an over is scored, a lime line says so: "Over 3 went for 5. You called 6-10: +3 points." (`latestResult` and `resultText` in `lib/feed.js`, tested.) Then "Your picks" and the leaderboard, where you are the lime row. Kept: 409 handling with `refreshDetail`, one pick per over, innings awareness, the shared predictions store with Match.

**Chat.** One scroller: the message list fills the space between the pinned bar and the box you type in, and the page itself does not scroll (checked: page height equals screen height). Your messages are lime on the right, everyone else's are dark bubbles under their name. Kept: stick to the bottom only within 40 px, the 280 limit, the 429 countdown, the 422 reason, the text kept in the box when it was not sent. New: a "N new messages" pill for someone reading back (the list does not move), the counter from 240 characters, and the box stays above the on-screen keyboard through the `--vvh` variable (`lib/useVisualViewport.js`).

**Ask.** The number in the answer is the graphic; the full sentence is always below it, and the numeral is `aria-hidden`. `askNumeral` (`lib/ask.js`) follows the four rules in `DESIGN.md` section 7 and is tested with answers built from the real templates in `server/src/services/ask.js`. Doubtful cases (refusal, AI unavailable, the last-ball answer, a number straight after a colon) show no number. Suggestions are a sideways-scrolling row, the mic turns red while listening, "Read aloud" is a toggle, and earlier answers sit below. Accessible names kept: "Your question", "Speak your question", "Stop listening", "Read answers aloud", "Listening… ask your question now."

Not tested on a real phone: the on-screen keyboard behaviour (`--vvh`) and Safari. Headless Chrome blocks the microphone, so the "listening" screenshot uses a stand-in recogniser; the real "Microphone access is blocked" message was seen too. Predict has no component test (it reads the live store, which has no way to be set up without a server); its logic is tested in the libraries and it was exercised live: signed out, signed in, lock, 409 path not forced.

Tests: web 208/208, production build OK. Screenshots in `phase-4/`.

## Phase 5: Sign in and create account

**What it is now.** A full-screen page: red with the ball that broke the stumps for sign in, lime with the helmet and bat for create account. The colour and the mascot swap when the mode changes (the artwork slams in, 420 ms). The artwork is drawn into the page as inline SVG (`components/Mascot.jsx`, from `web/src/assets/mascot-*.svg`, copies of `docs/redesign/assets`), not through `<img>`, so the "KRIK BUZZ" lettering gets Archivo. The form is a chalk panel with thick ink outlines. Sign in / Create account is a native radio group, so "Sign in" matches exactly one button. When the screen is short or the keyboard is open, the artwork shrinks to the room left (`ResizeObserver`, no scroll events); the form never shrinks. Signed in, Account is a bottom sheet over the screen you came from: name, email, Admin badge, Sign out; Close, the backdrop and Escape close it, Tab stays inside it.

**Returning to where the fan came from.** `router.returnTo()` remembers the screen Account was opened from. Sign in, create account, sign out and Close all go back there. Every screen stays mounted, so their state is intact. Checked live: signed out on Match, tapped "11+" in the quick prediction (it opened sign in), created an account, and landed on Match with "11+" still selected and "Lock in 11+" showing.

**Differences from the picture, on purpose.**
- Password hint is "At least 6 characters." (the design says 4; the server and `AccountView` already use 6). It is the placeholder, and it is also read out as the field's description.
- The mockup's "Off in this mockup" password text is not used.
- While Account is open the tab bar is `inert`, and the page behind a full-screen sign in is hidden.

**Test change (you asked to be told).** Two checks in `account.test.jsx` clicked a button named "Create an account" to switch mode. The switch is now a radio, so they click `getByRole('radio', { name: 'Create account' })`. No test was deleted or skipped; 7 new checks cover the radio group, switching, Close and Escape, the signed-in sheet, Sign out and the Admin badge, and 2 router checks cover `returnTo`.

**Not tested.** Safari and a real phone keyboard. The 320 px width for this screen. Focus trapping was tested in jsdom for the sheet only through Escape and the buttons, not Tab order in a browser.

Tests: web 217/217, production build OK, server 329/330 (the one failure is the same `commentary.test.js` timing race described under Phase 2: `server/` is identical to `main`, and I did not touch it). Screenshots in `phase-5/`.

## Phase 6: the big moments (branch `redesign-polish`)

- **SIX and OUT** (`lib/moment.js`, 6 tests): the card is taken over for 1.7 s (circle wipe 380 ms, the word slams in, the line draws). Only when exactly ONE new ball follows the one on screen, the connection is live and the page is visible. Never for the first load, a replay or a hidden page. The real score stays in the page for screen readers. Seen live: a SIX arrived and showed; nothing showed at load.
- **The opening** (`lib/opening.js`, `components/Opening.jsx`, 8 tests): a poster drawn OVER the live page, once per session, after the first balls load; the line draws 1.5 s, then it closes into the score card in 0.62 s (2.1 s in all). Measured in Chrome: the score card was in the page at 285 ms, the same moment the poster appeared, so it cannot delay the score. Skipped offline, on error, on another tab, with reduced motion. Tap, key or scroll skips it (checked). The counter shows the real number of balls loaded this innings.
- **Chapter scroll animation:** scroll-driven CSS (`animation-timeline: view()`, inside `@supports`). Transform and stroke offset only. Over a 150-frame scripted scroll the average frame was 16.8 ms. Kept.
- **Reduced motion** (checked in Chrome with the setting on): no opening, every animation `none`, and a SIX still shows as a still card.
- Not done: the pinned bar turning red during a wicket moment.

## Phase 7: finish

- **Wide screens** (`styles/wide.css`): from 1000 px Match is two columns (420 px sticky score card side, 560 px feed side); Predict, Chat and Ask are one 520 px column; the tab bar is a 420 px pill; sign in puts the artwork left and the form right. Checked at 1280 px.
- **Theme colour:** `index.html` and the manifest now use the ink `#0B0D0C` (was the old blue). `VERSION` in `sw.js` was bumped before this branch.
- **Accessibility pass** (script over every tab at 390 px): no control without a name, no duplicate ids, no focusable control inside `aria-hidden`, nothing under 40 px, headings in order. Speed: layout shift 0.024 over the first 6 s of a fresh load (under 0.1); production JS 95 KB gzipped.
- **Known limit:** content above the feed (the over strip) can change height as balls arrive. Chrome compensates with scroll anchoring; Safari may move the page by a few pixels.

## Laptop layout (second version; the first one, `709741a`, was reverted)

From 1000px: Match has two columns (left: score card, this over, players, Full scorecard, quick prediction, sticky and tightened to fit at 1366x620, 1440x750 and 1536x700; right: summary and feed). Predict is two columns (picker | picks and leaderboard), Ask two columns (question box and suggestions | answers), Chat one centred 760px column. No live panel on the other tabs. The tab bar is centred on the window in every tab. Below 1000px only invisible wrappers (`display: contents`) were added in Predict; the phone view measures the same.

Measured in Chrome at 1000x650, 1366x620, 1440x750, 1536x700 and 1920x950: Match's left column fits with the Lock in button showing and ends above the tab bar; both columns start at the same height; left and right margins match (within 3px, the scrollbar); the tab bar is centred; the chat and ask boxes, Predict's Lock in button and the end of every page are clear of the bar. Typed chat text, saved scroll position (900px on Match survived a trip to Predict), the "new ball" pill and a single score card all held. Screenshots: `progress/laptop/`.

## Home page (`docs/redesign/home/HOME.md`)

`views/HomeView.jsx` + `styles/home.css`: hero (inline-SVG lettering hidden from screen readers, one real `<h1>`, running mascot, red line that draws once, one sentence, a chip with the REAL batting team, score and overs, hidden until there is data and showing the connection badge instead of "Live" when not live), three panels (2.5 / 10 / 0; stacked on a phone, three columns from 1000px; numerals grow and the line draws with the same scroll-driven CSS as the over chapters), and IT'S ON with the batting mascot. A fixed "Watch live" at the bottom on phones; on laptops it is in the hero and the last section. The hero is sized from the height as well as the width (`clamp(560px, 100svh, 900px)`), so at 1366x650 the headline, mascot and Watch live all fit.

How it fits: `#/home` in the router. Shown only for a first visit with no `#` part (`localStorage` key `krikbuzz.home.seen`, written when the fan leaves; blocked storage means it just shows each visit). Links to `#/match`, `#/predict`, `#/chat`, `#/ask` skip it. Tapping "Krikbuzz" in the Match header (now a real button) opens it again. On Home there is no tab bar, pinned bar, Match header or notices; the live connection starts at once underneath. Watch live goes to Match and the opening plays: `App` now waits to decide the opening until the fan is off Home, and the opening no longer treats a bare `scroll` event as a skip (changing screen calls `scrollTo`, which fires one), only real scrolling (wheel, touch, keys, or moving more than 24px). Sign in and Create account open Account in the right mode (`#/account?mode=signup`); signing in goes to Match, closing returns to Home.

Tests: 3 route checks changed to start from a returning visit (the empty address now means Home on a first visit), 7 new route checks and 11 App-level checks in `home.test.jsx` (first visit, later visit, direct link to Predict, blocked storage, the opening playing after Watch live, sign in and where it returns to). Not tested: Safari, a real phone, a screen reader on this page.
