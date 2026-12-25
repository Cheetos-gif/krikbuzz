# Redesign the Krikbuzz Live website

Rebuild the look and feel of the website in `web/` to match a finished, approved design. The app already works. Your job is the interface: a few standout screens, very smooth scrolling, and a user experience that is a pleasure to use live, not just nice in a screenshot.

## Read first, before writing code

1. `CLAUDE.md`: how we work.
2. `docs/redesign/DESIGN.md`: the design and how it behaves. This is the spec.
3. Every picture in `docs/redesign/screens/`. Open them and look. If you cannot view images, tell me now.
4. `docs/FRONTEND_AUDIT.md`: the current app. **Section 8, "Must not break", is law.** Section 7 lists the problems this redesign should fix.
5. `web/src/`: the real code. Trust it over any document.
6. `docs/redesign/prototype-source.html`: only for exact values (sizes, SVG paths, keyframes).

Use the skills in this repo: `frontend-design`, `react-patterns`, `frontend-patterns`, `frontend-a11y`, `webapp-testing`. The design is already decided, so where a skill suggests another look, follow `DESIGN.md`.

Then give me a short plan: which files you will add or change, and anything in the design that clashes with the code. Wait for my go.

## What good looks like

- At 390px wide, each screen side by side with its picture looks like the same design.
- In one second, a fan can see the score, who is batting and what just happened.
- Reading the feed is never interrupted: no jumps, in Chrome or Safari, while balls arrive every 2.5 seconds.
- Switching tabs loses nothing: a half-typed message, a chosen range, the Ask history and the scroll position are all still there.
- Every number on screen is right, on every ball, including during a chase and just after an innings ends.
- It works with the keyboard, a screen reader and reduced motion.

## Rules

- **Do not change** the backend, the API, `liveStore.js`, `auth.js`, `api.js`, `speech.js` or `config.js`. If you think one must change, stop and ask me.
- No new runtime dependencies. React and CSS are enough. Keep plain CSS; you may split it into a few files.
- Reuse and restyle the components we have (`ConnectionBadge`, `Skeleton`, `ErrorState`, `EmptyState`, `Field`, `Leaderboard`) before making new ones.
- Put calculations (live batter figures, who is on strike, over chapters, the Ask number) in small pure functions with unit tests, not inside components.
- A new ball must not re-render what it did not change. Chat and Leaderboard should not re-render on every ball.
- Bundle fonts and artwork locally. The container's security policy blocks anything from a CDN.
- Never show made-up data. The names, scores and chat in the pictures are samples.
- Keep existing tests passing. If a visible label really has to change, update only that check and tell me why. Never delete or skip a test.
- Work on a branch called `redesign`, with small, clear commits. Ask me before pushing, merging or deploying.

## Build order

**The app must work and be good enough to submit at the end of every phase.** We submit on Sunday 27 December by 8 PM, and deployment and the walkthrough need time too.

After each phase: run the tests and the production build, open the real app with live balls, take screenshots at 390px and 360px, and compare them with the pictures. Fix what differs, commit, then show me the screenshots with a short, plain explanation of what you did and why. Wait for my go.

**Phase 1. Foundation.** Colours, font, type, buttons, inputs, badges, notices, states, tab bar. Every existing screen takes the new look with its current layout. Keep each tab mounted so nothing is lost when switching, and give each tab a hash address (`#/predict`) so Back works and the page title changes. A tab that is not showing must stop the microphone and speech.

**Phase 2. Match.** Score card, this over, live batters and bowler, chase line, pinned score bar, quick prediction, AI summary, scorecard sheet.

**Phase 3. Ball by ball.** The red line, over chapters, holding the list while someone reads, the "new balls" pill.

**Phase 4. Predict, Chat and Ask.**

**Phase 5. Sign in and create account.** Bold artwork, and returning to where the fan came from.

**Phase 6. The big moments.** The opening, SIX and OUT, the chapter scroll animation, reduced motion.

**Phase 7. Finish.** Wide screens, theme colour in `index.html` and the manifest, a new `VERSION` in `sw.js`, a last accessibility and performance pass, and a section in `WALKTHROUGH.md` with 5 practice questions.

If time runs short, stop after any phase. From phase 6 on, everything is polish.

## Watch out for

- In the current test for sign in, "Sign in" must match exactly one button. Make the Sign in / Create account switch a radio group, so it does not clash with the submit button.
- The voice tests look for these names: "Your question", "Speak your question", "Stop listening", "Read answers aloud" (checkable) and "Listening… ask your question now." Keep them as accessible names, even where the design shows shorter text or an icon.
- `backdrop-filter`, `filter` and big shadows make scrolling stutter on cheap phones. Avoid them.
- Test the awkward moments, not only the happy ones: 100+ runs, 10 wickets, over 10, a wide in an over, the innings break, two matches in one feed, the connection dropping and catching up, opening the app offline, and signed out on every tab.

Tell me plainly if something is not done or not tested.
