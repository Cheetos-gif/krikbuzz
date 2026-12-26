# Krikbuzz Live redesign: the final design

Approved by Chitrita on 25 Dec 2026. The pictures in `screens/` show how it must look. This file says how it must behave with the real app.

| File | Use it for |
| --- | --- |
| `screens/01` to `14` | One picture per screen, 390 x 844 at 2x. Match these. |
| `screens/15`, `16` | Filmstrips of the opening and the SIX moment, with times in ms |
| `prototype-source.html` | Source of the mockup. Read it for exact sizes, SVG paths, keyframes and easing. It will not run on its own: `{{name}}`, `<sc-if>` and `<sc-for>` belong to the design tool, and its script is fake match data. **Copy values from it, never its structure or its logic.** |
| `assets/mascot-*.svg` | Original artwork for sign in and create account |
| `assets/archivo-latin.woff2` | The font (SIL Open Font License, licence beside it) |

If they disagree: this file wins on behaviour, the pictures win on looks. `docs/FRONTEND_AUDIT.md` section 8 ("Must not break") wins over both.

---

## 1. The idea

The score is the poster. Numbers are the graphics, and one red line (the path of the ball) runs through everything. Big moments are short and never get in the way: the main screen is for reading the match at a glance.

Three places carry the drama. Everything else stays calm.

1. **Opening:** a full-screen score that shrinks into the score card.
2. **Over chapters:** each finished over is a giant numeral in the feed.
3. **Moments:** SIX and OUT take over the score card, and only the score card, for 1.7 seconds.

## 2. Tokens

| Token | Value | Use |
| --- | --- | --- |
| `--ink` | `#0B0D0C` | Page background, and text on lime, red, amber, chalk |
| `--chalk` | `#F4F6EF` | Text on dark, light cards and sheets |
| `--lime` | `#C8F135` | Score card, active tab, primary action, fours and sixes, "you" |
| `--red` | `#FF4D4D` | Wickets, ball line, Live badge, errors, sign-in background |
| `--amber` | `#FFC247` | Reconnecting badge, bat and bails in the artwork |
| `--card` | `#1D211E` | Dark cards, other people's chat bubbles |
| `--control` | `#262B27` | Tab bar, plain ball chips, secondary buttons |
| `--control-2` | `#343B36` | Range buttons on a dark card, skeleton bars |
| `--muted` | `#B4BAAF` | Secondary text on dark |
| `--rule` | `#2B302C` | Hairlines (decoration only) |
| `--edge` | `#6B736C` | Borders of inputs and outlined buttons on dark |

Checked contrast: chalk on ink 17.9, muted on ink 9.8, muted on card 8.2, ink on lime 14.9, ink on red 6.0, ink on amber 12.1. `--edge` on ink is 4.0. The mockup uses `#4A514B` for these borders, which is only 2.4 and fails the 3:1 target, so use `--edge` instead. Never put chalk or white text on red or lime.

**Font:** Archivo for everything, from the local file. Declare `font-weight: 100 900` and `font-stretch: 62% 125%`; the giant numerals depend on the width axis. Do not load it from a CDN: the container's Content-Security-Policy blocks that. Preload it and use `font-display: swap`.

| Role | Size / weight / width |
| --- | --- |
| Opening numerals | 418px / 900 / 70%, line-height .74, letter-spacing -.05em |
| Over chapter numeral | 330px / 900 / 122% (76% for over 10) |
| Predict numeral | 236px / 900 / 122% (80% for over 10) |
| Ask numeral | 210px / 900 / 84% (138px when longer than 3 characters) |
| Score card runs | 172px / 900 / 80% (132px from 100 runs), wickets 92px / 70% |
| Headings | 21 to 32px / 800 to 900 |
| Body | 16 to 17px, small 14 to 15px, never below 14px |

These are for a 390px wide phone. Scale the giant numerals with their container (container query units or `clamp()`), so nothing is clipped at 320 or 360px wide. The opening must also fit short screens (667px high). Use tabular numbers everywhere.

**Shape:** big cards radius 28px, 12px from the screen edge. Buttons 18 to 30px radius and 44px tall at least. No borders or shadows on cards: colour separates them.

**Focus ring:** 3px, 2px offset. Chalk on dark surfaces, ink on lime, chalk and red surfaces.

## 3. App shell

- **Header (Match only):** brand, connection badge, account button (first name, or "Sign in"). It scrolls away.
- **Pinned score bar:** 56px lime bar with score, overs and this over's balls. On Match it slides in when the score card has scrolled out of view. On the other three tabs it is always there, so nobody loses the match. Tapping it goes to the top of Match. It turns red during a wicket moment. While hidden it must not be focusable.
- **Tab bar:** floating pill, 60px, four text tabs, a lime pill that slides to the active one. Respect the safe-area inset. Tapping Match while on Match scrolls to the top.
- **Badge and account on other tabs:** when the status is not live, show the badge under the pinned bar. Account stays reachable from Match and from the sign-in prompts.
- **Notices** (caught up, offline, session expired): lime for good news, `--control` for offline, red for expired. See `14-states`.
- **First load:** the badge says "Connecting", not "Reconnecting", until the first time the socket is live. Do this in the UI, not in the store.

## 4. Match (`02`, `03`, `04`, `05`, `06`, `07`)

Order: score card, this over, two batters and the bowler, Full scorecard button, quick prediction, AI summary, ball by ball.

**Score card.** Team, innings or target, giant runs and wickets, overs of 10, run rate. In a chase: "Target 86" and "Need 35 off 26, at 8.08" (`chaseOf`). The runs tick up when they change.

**Batters and bowler must be live on every ball.** `match.scoreboard` only refreshes at the end of an over or on a wicket, so work the figures out from `snap.balls` for the current cycle and innings, with the same rules as `server/src/scorecard.js`:
- a wide is not a ball faced; leg byes are not charged to the bowler; a run out is not the bowler's wicket.
- 80 balls are kept and a full innings is about 65 to 72, so the whole innings is normally there. If it is not (the offline copy keeps 30), show `match.scoreboard` figures instead of wrong ones.
- **On strike:** a ball names the batters *before* it was bowled. Swap ends if the runs they ran are odd (`batRuns`, or `extras` for a leg bye), then swap again after the sixth legal ball. After a wicket the new batter's name is unknown until the next ball: show "New batter" in that row.

**Quick prediction.** Next open over only. Tap a range, then tap "Lock in". Two taps, so a slip never costs a prediction. "Locks in 2 balls" is `6 - legalBalls % 6`. Signed out: tapping a range opens sign in.

**AI summary.** Light card with an "AI" or "Auto" chip (`source`) and three highlights. Keep "Previous match" when the cycle differs.

**Full scorecard** opens as a bottom sheet with both tables: focus moves in and is trapped, Escape and the backdrop close it, focus returns to the button. Use a native `<dialog>` if possible.

**Ball by ball.**
- Newest first. Each ball is a chip on the red line. Fours and sixes lime, wickets red, and those rows are bold.
- Each finished over opens with its **chapter**, just above that over's six balls: 356px band, giant over number, the ball line looping through it, runs and wickets in that over, score at that point. Light by default. Lime with "+10 points" when the fan's prediction was right.
- Group by cycle, innings and over, because the 80 balls can span two matches. Label a change of innings. Only draw a chapter when every ball of that over is in memory.
- Prefer the server's points for a fan's prediction. `/predictions/me` covers only the current innings, so keep the ones already loaded when the innings changes.
- **Never move the page under someone who is reading.** Once they scroll into the feed, hold the list as it is and show a "3 new balls" pill. Tapping it goes to the top and releases the list. Scrolling back up releases it too.
- "Commentary on its way" shows on the newest ball until its line arrives.

## 5. Predict (`08`, `09`)

Light card, giant over number, the red line behind it. Over buttons (up to three from `openOvers`) replace the dropdown and show a picked over. Same tap-then-lock as Match. After locking, the pick is shown large with "We score it when the over ends."
The rule line "Right range: 10 points. One range away: 3." shows for everyone. When an over is scored, say so: "Over 4 went for 14. You called 11+: +10 points."
Below: your picks, then the leaderboard with "you" as a lime row. All existing rules stay: 409 handling, `refreshDetail`, one per over, innings awareness. Match and Predict must share one source for the fan's predictions.

## 6. Chat

No picture of its own: use the chat part of `prototype-source.html`. Bubbles, yours on the right in lime. The message list fills the screen between the pinned bar and the composer, so there is one scroller, not a box inside a page. Keep: stick to the bottom only within 40px, 280 limit, the 429 countdown, the 422 reason, the message kept in the box when it was not sent. Add a "New messages" pill for someone reading back. Show the counter from 240 characters. With the keyboard open the composer must stay visible.

## 7. Ask (`10`, `11`)

The number in the answer becomes the graphic. The full sentence is always below it, and the numeral is `aria-hidden`.

The API returns only `{ answer, source }`, so pick the number carefully. A wrong giant number is worse than none:
1. No numeral when `source` is `refusal` or `fallback`.
2. No numeral when the answer starts with "After " (the last-ball answer).
3. If there are scores like `38/1`, use the **last** one. During a chase the score answer names the first innings first.
4. Otherwise use the first number, unless it comes straight after a colon, as in "(fours: 4".
5. Test this with real answers copied from `server/src/services/ask.js`.

Keep all four source labels, the five suggestions as a sideways-scrolling row, voice input, read aloud, and earlier answers below. Listening turns the mic button red.

## 8. Sign in and create account (`12`, `13`)

Full screen. Red with the ball that broke the stumps for sign in, lime with the helmet and bat for create account. The background colour and mascot swap when the mode changes.
- Put the SVG **inline in the DOM** (a component), not in an `<img>`: its lettering uses Archivo, which an image cannot load.
- The form is a chalk panel with thick ink outlines. When the keyboard is open or the screen is short, the artwork gives up space and the page scrolls. The form never does.
- Keep every existing validation, message, hint and autocomplete value from `AccountView`. Password hint: "At least 6 characters." (a new password needs 6; signing in accepts any length, so older accounts still work). The mockup's "Off in this mockup" text must not be copied.
- After signing in, go back to where the fan came from, with their chosen range still selected.
- Signed in: a sheet with name, email, admin badge and Sign out.

## 9. States (`14`)

Connection badges, caught-up notice, offline, loading, error, empty. The skeleton has the shape and height of the real score card, so nothing jumps. When reconnecting or offline, the score must not look live: turn the "Live" cues off.

## 10. Motion

| What | How |
| --- | --- |
| Opening | Once per browser session, after the first snapshot loads. The line draws in 1.5s, then the poster closes into the score card (`clip-path`, 620ms, `cubic-bezier(.7,0,.15,1)`). At most 2.5s in total (the mockup holds longer). Any tap, key or scroll skips it. The counter shows the real number of balls loaded this innings. Skipped when offline, on an error, or when the page opens on another tab. |
| Score change | Digits rise 350ms |
| New ball chip | Pops 350ms |
| SIX / OUT | Circle wipe 380ms, word slams in, line draws, gone after 1.7s. Only when **one** new ball arrives live. Never for replayed or first-loaded balls, never when Match is not on screen. The real score stays readable to screen readers. |
| Over chapter | Numeral grows and line draws as it scrolls into view: CSS `animation-timeline: view()` inside `@supports`. Elsewhere it is simply still. No scroll listeners for this. |
| Tab pill, pinned bar, sheets | 320 to 340ms |

- Animate only `transform`, `opacity`, `clip-path` and stroke offset.
- Native scrolling only. No scroll hijacking, no smooth-scroll library.
- `prefers-reduced-motion`: no opening, no wipes, no scroll animation. A wicket or six still shows as a still card.
- No new runtime dependencies. CSS does all of this.

## 11. Laptops and wide screens (from 1000px; replaces the earlier version of this section)

Below 1000px nothing changes: one centred column of 480px at most, exactly as in the phone sections above.

From 1000px every tab has **two columns**, about 420px and 560px, centred, with 24px between them.

**Left, on Match, Predict, Chat and Ask: one sticky live panel.** Score card, this over, both batters and the bowler, and the Full scorecard button. It is drawn **once** for all tabs (the app decides with a media query in JavaScript, so there is no hidden second copy, no duplicate ids or labels), it stays exactly where it is when the tab changes, and it owns the SIX and OUT takeover, so a takeover can only appear once. Below 1000px the same parts sit at the top of Match, as before.

**Right, by tab:**
- Match: quick prediction, AI summary, then ball by ball.
- Predict: the over picker and ranges, then the rule line, your picks and the leaderboard.
- Chat: the messages fill the height and the box you type in is always visible at the bottom.
- Ask: question box, suggestions and answers.

**Fit.** The whole live panel must fit without being cut off at 1366x768, 1440x900 and 1536x864, allowing for the browser's own bars (tested at about 1366x620, 1440x750 and 1536x700). Under 780px of height the panel tightens its spacing and the big numerals shrink; Predict's card is shorter. If the screen is shorter still, the panel scrolls by itself (it never grows past the screen).

**Tab bar.** The floating pill (420px) is centred under the **right** column, not the page, so it never covers the live panel. The page keeps 108px free at the bottom, and Chat and Ask panes stop above it, so it never covers the last content or the chat input. The pinned score bar and the second connection badge are not used (the live panel and the header already show them).

**Sign in.** Artwork on the left half, form on the right half, as before. **Opening:** keeps its phone proportions, centred on full-screen lime.
