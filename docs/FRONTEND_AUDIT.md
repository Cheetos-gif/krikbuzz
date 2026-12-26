# Frontend audit (for the redesign)

Written for a designer who cannot see the repository. It describes the web client in `web/` as it exists at commit `6029c3c` (main, 25 Dec 2026).
Nothing here changes code. No secrets, tokens or `.env` values appear in it. Tokens in examples are shown as `<jwt, redacted>`.

**How to read the evidence tags**

| Tag | Meaning |
| --- | --- |
| **[code]** | Read directly from the source file named. |
| **[measured]** | Measured in real Chrome (headless, 512x746 window, production build) against a local copy of the backend on 25 Dec 2026. Headless Chrome would not go narrower than about 500 px, so the 360 px width was **not** re-measured for this audit. |
| **[inference]** | Reasoned from the code or the spec, **not** tested. |
| not found | I looked and it does not exist in the repository. |

---

## 1. Setup

| Topic | What exists | Version (installed) |
| --- | --- | --- |
| UI library | React, function components and hooks only | `react` 19.3.1, `react-dom` 19.3.1 (declared `^19.0.0`) |
| Language | Plain JavaScript and JSX. TypeScript: not found | n/a |
| Build tool | Vite with `@vitejs/plugin-react` | `vite` 6.4.6, plugin 4.7.0 |
| Styling | **One hand-written CSS file**, `web/src/styles.css` (179 lines), plain CSS with custom properties. No Tailwind, Sass, CSS modules or CSS-in-JS | n/a |
| Component library | not found | n/a |
| Icons | Four inline SVG icons in `web/src/components/ui.jsx` (`Icon.match/predict/chat/ask`). No icon package | n/a |
| Fonts | System font stack only. No web fonts are loaded | n/a |
| Animation | One CSS keyframe (`shimmer`, skeleton loader). No animation library. No CSS transitions | n/a |
| Routing | **not found.** No router. The screen is one `useState('match')` in `App.jsx`. The URL never changes | n/a |
| State management | No state library. Two hand-written external stores, read with React's `useSyncExternalStore`: `lib/liveStore.js` (match, balls, chat, leaderboard, connection) and `lib/auth.js` (signed-in user) | n/a |
| Data fetching | One small `fetch` wrapper, `lib/api.js`. No React Query or SWR | n/a |
| Realtime | Browser `WebSocket`, owned only by `liveStore.js` | n/a |
| Forms | Plain controlled inputs. No form library | n/a |
| Voice | Browser Web Speech API (`lib/speech.js`), feature-detected | n/a |
| Tests | `vitest` 2.1.9, `jsdom` 25.0.1, `@testing-library/react` 16.3.3, `@testing-library/jest-dom` 6.9.1, `@testing-library/user-event` 14.6.15. 69 tests in 6 files | n/a |
| Lint / format | ESLint, Prettier, EditorConfig: not found | n/a |

Only two runtime dependencies exist: `react` and `react-dom`. Everything else is a dev dependency. Production bundle: 258 kB JavaScript (80.7 kB gzipped) and 7.7 kB CSS **[measured, build output]**.

**Entry points and build facts**

| File | Role |
| --- | --- |
| `web/index.html` | Page shell. Loads `/config.js` (plain script) and then `/src/main.jsx` (module). Sets `theme-color` `#0b1220`, viewport with `viewport-fit=cover` |
| `web/src/main.jsx` | Mounts `<App />` inside `<StrictMode>`. Registers the service worker only in production builds |
| `web/src/App.jsx` | App shell: top bar, notices, active screen, bottom navigation |
| `web/public/config.js` | Runtime backend address (empty by default). The container image rewrites it at start-up |
| `web/public/sw.js` | Service worker: caches the app shell so it opens offline. Never touches API or WebSocket |
| `web/public/manifest.webmanifest` | Installable app: name "Krikbuzz Live", `display: standalone`, portrait, background and theme `#0b1220`, icons 192 and 512 (`purpose: "any maskable"` on both) |
| `web/public/icon-v2-*.png`, `apple-touch-icon-v2.png`, `favicon-v2-*.png` | App icons (the "Big K", see `docs/redesign/icon/ICON.md`). The old `icon-192.png` and `icon-512.png` are kept so that anything still asking for them gets an image |
| `web/vercel.json` | Vercel build and headers (`nosniff`, referrer policy, service worker not cached) |
| `web/docker/nginx.conf` | Container hosting. **Sets a strict Content-Security-Policy**, see "Must not break" |

Where the backend lives is chosen by `web/src/config.js`, first match wins: `window.__KRIKBUZZ__` (from `/config.js`), then the build variables `VITE_API_URL` and `VITE_WS_URL`, then (dev only) `http://localhost:3000`, otherwise the same host as the page. Values are trimmed. The match id is hard-coded to `demo` (`MATCH_ID`).

---

## 2. Screens

There are **five screens**, switched by `view` state in `App.jsx`. There are no URLs for them.

| Screen | Reached by | Purpose |
| --- | --- | --- |
| Match | Bottom tab "Match" (default) | Live score, this over, innings summary, ball-by-ball feed, full scorecard |
| Predict | Bottom tab "Predict" | Pick a runs bucket for an upcoming over, see own picks and the leaderboard |
| Chat | Bottom tab "Chat" | Read and send fan chat |
| Ask | Bottom tab "Ask" | Ask the match a question (typed or spoken). Works without signing in |
| Account | Top-right button (**not** a tab) | Sign in, create account, sign out |

### App shell (every screen) `web/src/App.jsx`

Top to bottom:

1. **Skip link** "Skip to content" (visible only on keyboard focus).
2. **Top bar** (sticky, blurred background): brand "Krik**buzz** Live" on the left, connection badge, account button ("Sign in" or the first name).
3. **Main area** (`<main>`, one column, 14 px padding and gap). In order, each only when it applies:
   - Session-expired notice with a "Sign in" chip.
   - Short notice (for example "Caught up on 5 missed balls.", shown for 6 s).
   - Offline notice ("You are offline. This is the scorecard as of 9:41 PM. It will update by itself when you are back online.").
   - Error card with "Try again" (only when nothing could be loaded and nothing is saved).
   - Loading skeleton (first load only).
   - The active screen.
4. **Bottom navigation** (fixed, 4 equal tabs: icon above label, 56 px tall, safe-area aware).

The content column is `max-width: 720px`, centred, on every screen size.

### Match `web/src/views/MatchView.jsx`

1. Hidden heading "Live match" and a hidden live region that speaks only wickets, boundaries, end of over and innings break.
2. **Score card** (centred): "Team name · 1st/2nd innings", big score `runs/wickets`, line "Overs 7.1 / 10" and "Run rate 5.44", then in the second innings a highlighted line "Target 94: need 56 from 46 balls (required 7.30)", then a two-row list "Batting: striker, non-striker" and "Bowling: bowler".
3. **This over** card: round 40 px chips, one per ball of the current over (`0 1 4 6 W Wd Nb Lb`). Four = green outline, six = filled green, wicket = filled red, extra = amber outline.
4. **Innings summary** card (only the newest summary): title "Innings N summary" with an "AI" or "Auto" badge, a paragraph and a bullet list of highlights. Prefixed "Previous match:" when it belongs to the previous loop of the demo match.
5. **Ball by ball** card: the last 25 balls, newest first. Each row: over label (`7.1`), result ("Four", "Wicket: X caught"), "bowler to batter", then the commentary line. Wicket rows have a red left border, four and six a green one.
6. **Full scorecard**: a collapsed `<details>` with a batting table (R, B, 4s, 6s) and a bowling table (O, R, W). Hidden when there are no batters yet.

Empty case: a card "Waiting for the first ball". Loading case: skeleton card.

### Predict `web/src/views/PredictView.jsx`

1. Title "Predict the over".
2. One of three things:
   - **Signed out:** a card explaining the game ("Right bucket: 10 points. Next bucket along: 3.") and a "Sign in or create an account" button.
   - **Signed in, no overs left:** empty card "No overs left to predict".
   - **Signed in:** a form with a dropdown "Which over?" (the next three open overs, marked "· picked" when already chosen), a radio group "Runs in that over" with three large buttons `0-5`, `6-10`, `11+`, a "Lock in prediction" button, the note "An over locks the moment its first ball is bowled. One prediction per over.", and a result line (green success or red error).
3. **Your predictions this innings** table (over, your pick, points or "waiting"). Hidden when empty.
4. **Leaderboard** table (rank, fan, points, right/total). The signed-in fan's row is highlighted. Empty card "No predictions yet" when nobody has predicted.

### Chat `web/src/views/ChatView.jsx`

1. Title "Fan chat".
2. **Messages** card: a scrolling list (max height 46% of the viewport) of `Name message` lines, or the plain text "No messages yet. Say something about the match."
3. **Signed out:** card "Sign in to join the chat" and a button. **Signed in:** form with one text input (max 280), a counter `12/280`, an inline error, a "Send" button (becomes "Wait 7s" after a rate limit) and the note "Up to 5 messages every 10 seconds. Abuse is blocked automatically."

### Ask `web/src/views/AskView.jsx`

1. Title "Ask the match".
2. Form card: question input (max 300), hint text, buttons "Ask" and (only if the browser supports speech recognition) "Speak your question", a status line "Listening… ask your question now.", a checkbox "Read answers aloud" (only if the browser can speak), and five suggestion chips ("What's the score?", "Who is the top scorer?", "Who is the best bowler?", "What happened on the last ball?", "What is the run rate?").
3. **Answers**: newest first, at most 6. Each card shows the question (small, muted), the answer (left border colour by source) and a source label.

| Source | Label shown | Left border |
| --- | --- | --- |
| `direct` | From the match data | green (default) |
| `ai` | AI, checked against the data | green (default) |
| `refusal` | Not in the match data | amber |
| `fallback` | AI unavailable | red |

### Account `web/src/views/AccountView.jsx`

- **Signed in:** "Your account", "Signed in as **Name** (email)", an "Admin" badge for admins, a "Sign out" button.
- **Signed out:** "Sign in" or "Create your account" (toggle chip below the form). Fields: Name (sign-up only), Email, Password. Inline errors per field, one form-level error. After success it always returns to **Match**.

---

## 3. Components

All components are function components. "Reusable" means it has no knowledge of one screen.

### Shared: `web/src/components/ui.jsx` (reusable)

| Name | Props | Used in | Notes |
| --- | --- | --- | --- |
| `ConnectionBadge` | `status`: `live` / `loading` / `reconnecting` / `offline` / `error` | `App.jsx` (top bar) | Pill with a coloured dot and a label. `role="status"` |
| `Skeleton` | `lines` (3), `label` ("Loading") | `App.jsx`, `MatchView.jsx` | Shimmering grey bars inside a card |
| `ErrorState` | `message`, `onRetry` | `App.jsx` | Red-bordered card with an optional "Try again" button |
| `EmptyState` | `title`, `children` | `MatchView.jsx`, `PredictView.jsx` | Centred card, bold title, muted text |
| `Field` | `id`, `label`, `error`, `hint`, plus any `<input>` props | `AccountView.jsx` | Label + input + hint + error, wired with `aria-describedby` |
| `Icon` | not a component: an object with four SVG elements `match`, `predict`, `chat`, `ask` | `App.jsx` (bottom nav) | 24x24 viewBox, `currentColor`, stroke 2 |

### Screen components (tied to one screen)

| Name | File | Props | Used in | Reusable? |
| --- | --- | --- | --- | --- |
| `App` | `src/App.jsx` | none | `main.jsx` | Shell only |
| `MatchView` | `src/views/MatchView.jsx` | `snap` | `App.jsx` | Screen |
| `ScoreCard` (internal) | same | `match`, `balls` | `MatchView` | Tied to Match |
| `OverStrip` (internal) | same | `balls` | `MatchView` | Tied. The ball chip could be reused |
| `BallFeed` (internal) | same | `balls` | `MatchView` | Tied |
| `SummaryCard` (internal) | same | `summary`, `isCurrent` | `MatchView` | Tied |
| `Scorecard` (internal) | same | `match` | `MatchView` | Tied |
| `PredictView` | `src/views/PredictView.jsx` | `snap`, `auth`, `live`, `goAccount` | `App.jsx` | Screen |
| `Leaderboard` (exported) | same | `rows`, `userId` | `PredictView` only | Reusable in principle |
| `MyPredictions` (internal) | same | `items` | `PredictView` | Tied |
| `ChatView` | `src/views/ChatView.jsx` | `snap`, `auth`, `live`, `goAccount` | `App.jsx` | Screen. Uses no shared component |
| `AskView` | `src/views/AskView.jsx` | `auth`, `speech` (optional, for tests) | `App.jsx` | Screen |
| `AccountView` | `src/views/AccountView.jsx` | `auth`, `authStore`, `onDone` | `App.jsx` | Screen |

Logic helpers (no markup): `src/lib/format.js` (overs label, run rate, chase maths, ball symbols and words, which overs are still open), `src/lib/useStore.js` (`useStore`, `useAuth`), `src/lib/api.js`, `src/lib/auth.js`, `src/lib/liveStore.js`, `src/lib/speech.js`.

Class names are the styling contract. The ones the markup depends on are listed in section 6.

---

## 4. Data used by each screen

The base address is the backend (`API_URL`). `:id` is always `demo`. Examples below are real responses captured on 25 Dec 2026 from the live backend, or from a local copy where noted (the live chat and leaderboard were empty). Arrays are shortened. Team and player names are fictional.

### 4.1 Loaded once at start-up and kept in the live store (all screens)

| Call | Used for |
| --- | --- |
| `GET /api/matches/demo` | Teams, overs per side, scoreboard detail, cycle |
| `GET /api/matches/demo/leaderboard` | Leaderboard rows |
| `GET /api/matches/demo/chat?limit=50` | Last 50 chat messages |
| `GET /api/matches/demo/summaries` | Innings summaries (newest first) |
| `GET /api/matches/demo/balls?since=<n>&limit=100` | Recent balls (the last 80 are kept) |
| WebSocket `/ws?matchId=demo&since=<lastSeq>` | Live messages, see 4.2 |

`GET /api/matches` (the match list) exists on the backend and is **not used** by the web client.

**`GET /api/matches/demo`** (shortened)

```json
{
  "id": "demo", "teamA": "Mumbai Mavericks", "teamB": "Chennai Chargers", "overs": 10,
  "cycle": 576, "innings": 1, "battingTeam": "b", "battingTeamName": "Chennai Chargers",
  "lastSeq": 70273,
  "scoreboard": {
    "runs": 39, "wickets": 3, "legalBalls": 43, "overs": "7.1", "runRate": 5.44, "extras": 2,
    "batters": [ { "name": "Karthik Raman", "runs": 4, "balls": 5, "fours": 0, "sixes": 0, "out": true, "outKind": "caught" } ],
    "bowlers": [ { "name": "Ishaan Rao", "legalBalls": 12, "runs": 22, "wickets": 0, "overs": "2.0" } ],
    "fallOfWickets": [ { "wicket": 1, "runs": 12, "overs": "1.2", "player": "Karthik Raman" } ]
  },
  "firstInnings": null,
  "chase": null,
  "predictionWindow": { "innings": 1, "nextOver": 8, "buckets": ["0-5", "6-10", "11+"] }
}
```

In the second innings (local copy): `"firstInnings": { "runs": 93, "wickets": 5, "overs": "10.0" }` and `"chase": { "target": 94, "runsNeeded": 56, "ballsLeft": 46, "requiredRate": 7.3 }`.

**`GET /api/matches/demo/balls?since=70270&limit=3`** returns `{ "balls": [...], "nextSince": 70273, "more": true }`. One ball:

```json
{
  "type": "ball", "seq": 70272, "matchId": "demo", "cycle": 576, "innings": 1, "battingTeam": "b",
  "over": 6, "ballInOver": 6, "legal": true,
  "batter": "Aditya Krishnan", "nonStriker": "Dhruv Menon", "bowler": "Yash Deshmukh",
  "batRuns": 1, "extras": 0, "extraType": null, "runs": 1,
  "wicket": false, "wicketKind": null, "playerOut": null,
  "scoreRuns": 39, "scoreWickets": 3, "legalBalls": 42, "target": null,
  "inningsEnd": false, "matchEnd": false,
  "commentary": "Aditya Krishnan nudges a single off Yash Deshmukh. 39/3.",
  "createdAt": "2026-12-25T17:38:58.540Z"
}
```

`over` counts from 0 (the screen shows `over + 1`). `extraType` is `null`, `wide`, `noball` or `legbye`. `battingTeam` is `a` or `b`. `target` is `null` in the first innings.

**`GET /api/matches/demo/summaries`**

```json
{ "summaries": [ {
  "type": "summary", "matchId": "demo", "cycle": 575, "innings": 1,
  "summary": "Mumbai Mavericks scored 85/1 in 10.0 overs (run rate 8.5). They set a target of 86.",
  "highlights": [ "Aarav Sharma top-scored with 34 off 22 balls (fours: 4, sixes: 1).", "..." ],
  "source": "template", "createdAt": "2026-12-25T17:34:28.943Z"
} ] }
```

`source` is `ai` or `template`.

**`GET /api/matches/demo/leaderboard`** (local copy; up to 50 rows)

```json
{ "leaderboard": [ { "rank": 1, "userId": 3, "name": "Asha", "points": 10, "predictions": 1, "correct": 1 } ] }
```

**`GET /api/matches/demo/chat?limit=50`**

```json
{ "messages": [ { "type": "chat", "id": 19, "matchId": "demo", "userId": 121, "name": "Audit Fan", "text": "spam 2", "createdAt": "2026-12-25T17:39:25.189Z" } ] }
```

### 4.2 WebSocket messages (received only; the client sends nothing)

Handled in `liveStore.js`. Every screen sees them through the shared `snap`.

| `type` | Effect on screens | Real example |
| --- | --- | --- |
| `ball` | Match (score, strip, feed). Predict (which overs are open) | The ball object in 4.1. On the wire its `commentary` is usually `null`, because the line follows separately |
| `commentary` | Match feed row gets its line | `{ "type": "commentary", "ballSeq": 2958, "text": "FOUR! Dhruv Menon finds the gap off Tanay Gokhale. 60/2.", "source": "template" }` |
| `leaderboard` | Predict | `{ "type": "leaderboard", "leaderboard": [ { "rank": 1, "userId": 3, "name": "Asha", "points": 10, "predictions": 1, "correct": 1 } ] }` |
| `chat` | Chat | Same object as a chat message in 4.1 |
| `summary` | Match summary card | Same object as a summary in 4.1 |
| `resync` | Reloads everything over HTTP | `{ "type": "resync", "fromSeq": <newest seq minus 2000>, "reason": "too far behind to replay" }` (shape from `server/src/hub.js`; the replay cap is 2000 balls; **not captured live**, so no real sample) |

### 4.3 Per screen

| Screen | Reads | Writes |
| --- | --- | --- |
| Match | `match`, `balls`, `summaries` from the store (all of 4.1 and 4.2) | none |
| Predict | `match.overs`, `balls`, `leaderboard` from the store. **Own call:** `GET /api/matches/demo/predictions/me` (signed in) | `POST /api/matches/demo/predictions` |
| Chat | `chat` from the store | `POST /api/matches/demo/chat` |
| Ask | none | `POST /api/matches/demo/ask` |
| Account | the auth store | `POST /api/auth/login`, `POST /api/auth/signup` |

Real request and response shapes (local copy, token redacted):

| Call | Request body | Response |
| --- | --- | --- |
| `POST /api/auth/signup` | `{ "name": "Audit Fan", "email": "<email>", "password": "<password>" }` | 200 `{ "token": "<jwt, redacted>", "user": { "id": 121, "email": "<email>", "name": "Audit Fan", "role": "fan" } }` |
| `POST /api/auth/login` | `{ "email", "password" }` | Same shape. Wrong password: 401 `{ "error": "invalid email or password" }`. Duplicate sign-up: 409 `{ "error": "email already registered" }` |
| `GET /api/matches/demo/predictions/me` (Bearer) | none | 200 `{ "predictions": [ { "cycle": 25, "innings": 2, "over": 5, "bucket": "6-10", "points": null } ] }` (current innings only) |
| `POST /api/matches/demo/predictions` (Bearer) | `{ "innings": 2, "over": 5, "bucket": "6-10" }` | 200 `{ "prediction": { "cycle": 25, "innings": 2, "over": 5, "bucket": "6-10", "points": null } }` |
| same, already picked | same | 409 `{ "error": "you already predicted this over" }` |
| same, over already started | `{ "innings": 2, "over": 0, "bucket": "0-5" }` | 409 `{ "error": "this over has already started; predictions are locked", "openInnings": 2 }` |
| same, no login | any | 401 `{ "error": "missing bearer token" }` |
| `POST /api/matches/demo/chat` (Bearer) | `{ "text": "What a delivery!" }` | 200 `{ "message": { "type": "chat", "id": 15, "matchId": "demo", "userId": 121, "name": "Audit Fan", "text": "What a delivery!", "createdAt": "..." } }` |
| same, too fast | any | 429 `{ "error": "slow down: try again in 10s", "retryAfterMs": 9886 }` |
| same, empty text | `{ "text": "" }` | 400 `{ "error": "text must be 1 to 280 characters" }` |
| same, blocked by moderation | any | 422 `{ "error": "message blocked by moderation", "reason": "..." }` (from `server/src/routes/chat.js` and `app.js`; **not captured**, the local word list did not block my test text) |
| `POST /api/matches/demo/ask` (token optional) | `{ "question": "What's the score?" }` | 200 `{ "answer": "Mumbai Mavericks scored 93/5 in 10.0 overs. Chennai Chargers are 38/1 after 2.2 overs (run rate 16.29).", "source": "direct" }` |
| same, unanswerable | `{ "question": "Who will win this match?" }` | 200 `{ "answer": "I can only answer from this match's data.", "source": "refusal" }` |

Fields the backend sends that **no screen uses**: `match.firstInnings`, `match.chase`, `match.battingTeamName`, `match.predictionWindow`, `match.innings`, `match.battingTeam`, `scoreboard.fallOfWickets`, `scoreboard.extras`, `scoreboard.runRate` (the client works out its own), ball `matchEnd`, `extras`, `runs`, `createdAt`, commentary `source`, summary `createdAt`. These are available to the redesign without any backend change.

---

## 5. States

"Exists" means a designed state is shown today. "Missing" means the user sees nothing special or an unstyled fallback.

| State | Where it exists today | Missing |
| --- | --- | --- |
| **Loading** | App-wide skeleton card on first load (`Skeleton`, 4 grey bars, not shaped like the real layout). Button labels change: "Locking in…", "Sending…", "Asking…", "Please wait…" | No loading state for the "my predictions" request. No skeleton for Chat, Ask or Predict content. Skeleton does not match the final layout **[inference: layout shift on first load]** |
| **Empty** | Match: "Waiting for the first ball". Predict: "No predictions yet" (leaderboard), "No overs left to predict". Chat: plain text "No messages yet…". Ask: plain text hint | Chat uses plain text, not the shared `EmptyState`. No empty state for "my predictions" (it hides). No empty state for the summary (it hides) |
| **Error** | App-wide `ErrorState` with "Try again" (first load failed and nothing saved). Per form: inline error text (Predict result line, Chat error, Ask error, Account field errors and form error). HTTP 429 and 422 have their own wording | Failure of `GET predictions/me` is **swallowed silently**. A failed refresh of match detail is silent. No toast or banner system. No error boundary (a render crash would blank the app) |
| **Reconnecting** | Badge turns amber "Reconnecting…". After catching up, a green notice "Caught up on N missed balls." for 6 s | No visual cue on the score itself that it may be stale. No countdown or attempt count. Chat and Predict show nothing special |
| **Offline** | Badge red "Offline", notice with the time of the saved scorecard, saved scorecard shown, retry every 10 s | Predict, Chat and Ask are not disabled while offline (they fail on submit) |
| **Logged out** | Predict and Chat show a card with a "Sign in or create an account" button. Ask works logged out. Match works logged out. Chat messages are readable logged out | Account button only says "Sign in". Sending after sign-in returns to **Match**, not the screen the fan came from |
| **Session expired** | Red-bordered notice "Your session expired. Please sign in again." with a button | none |
| **Prediction locked** | Locked overs are **not listed**: only the next three overs after the one in progress are offered. A picked over shows "· picked" and the button reads "Already predicted" (disabled). A late submit shows the server's text ("this over has already started; predictions are locked") and refreshes match detail. The note "An over locks the moment its first ball is bowled" is always visible | No display of which over is live or locked now. No countdown or "closes in" cue (the backend gives none). No celebration or feedback when an over is scored (points just change from "waiting" to a number). Scoring rules (10 and 3 points) are shown **only to logged-out fans** |
| **Match ended** | Summary card text (for example "…won the match by 6 runs") and the "Previous match:" prefix | **No result screen or banner.** The UI never reads `matchEnd`. The demo match loops, so the screen moves straight on to the next match |
| **Rate limited** | Chat: error text plus a live countdown ("Wait 7s"). Ask: a "too fast" message | Predict has no rate-limit state |
| **Voice** | "Listening…" line, error text for blocked microphone, no speech, no microphone, network | Not tested with a real microphone and accent |

---

## 6. Current style

Source of truth: `web/src/styles.css`. Dark theme only (`color-scheme: dark`). No light theme.

### Colours

| Token | Hex | Used for |
| --- | --- | --- |
| `--bg` | `#0b1220` | Page background, input background, theme colour |
| `--surface` | `#131c2e` | Cards, bottom nav |
| `--surface-2` | `#1b2740` | Raised items: feed rows, chips, ball chips, secondary buttons |
| `--line` | `#2a3a5a` | All borders and table rules |
| `--text` | `#eef2fa` | Body text |
| `--muted` | `#a9b8d3` | Secondary text, table headers, idle nav |
| `--accent` | `#3ddc97` | Brand highlight, primary buttons, boundaries, success, active tab |
| `--accent-ink` | `#04281a` | Text on accent |
| `--warn` | `#ffbd5c` | Chase numbers, extras, reconnecting dot, refusal answers |
| `--danger` | `#ff7b7b` | Errors, wickets, offline dot |
| `--focus` | `#8fd0ff` | Keyboard focus ring (3 px, 2 px offset) |
| (literal) | `#2a0707` | Text on a wicket chip |

Contrast **[measured, computed from these hex values]**:

| Pair | Ratio | Verdict |
| --- | --- | --- |
| Text on background / surface / surface-2 | 16.7 / 15.2 / 13.3 : 1 | Pass |
| Muted on background / surface / surface-2 | 9.4 / 8.5 / 7.4 : 1 | Pass |
| Accent on surface / surface-2 | 9.6 / 8.4 : 1 | Pass |
| Primary button text on accent | 9.0 : 1 | Pass |
| Warn on surface, danger on surface | 10.3, 6.8 : 1 | Pass |
| Wicket chip text on danger | 7.4 : 1 | Pass |
| Border `--line` against surface / background | **1.50 / 1.65 : 1** | **Fails the 3:1 target for input and control boundaries** |

### Type

| Item | Value |
| --- | --- |
| Font family | `system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif` (no web font) |
| Body | 16 px, line height 1.5 |
| Screen title (`.view-title`) | 1.25 rem |
| Card heading | 1 rem, bold |
| Big score | 3.4 rem at phone width, 4.4 rem from 640 px up. Weight 800, tabular numbers |
| Small text | 0.875 rem (14 px) |
| Nav label | 0.85 rem (13.6 px) |
| Badge | 0.8 rem |
| Table header | 0.85 rem |
| Numbers | `font-variant-numeric: tabular-nums` on score, tables, chips |

### Spacing and shape

| Item | Value |
| --- | --- |
| Page column | max width 720 px, centred; `main` padding 14 px; gap between cards 14 px |
| Card | padding 14 px, 1 px `--line` border, radius 14 px; children spaced 10 px |
| Buttons and inputs | min height 46 px, radius 10 px |
| Ball chip | 40 x 40 px circle, 2 px border |
| Prediction choice | min height 54 px, three equal columns, 8 px gap |
| Suggestion chip | 42 px tall **[measured]**, fully round |
| Bottom nav | 4 equal columns, 56 px tall, 22 px icons, 3 px accent bar on the active tab |
| Top bar | sticky, 10 px by 14 px padding, translucent with blur |
| Chat list | max height 46% of the viewport, scrolls inside the card |
| Page bottom padding | 84 px (96 px from 640 px up) to clear the nav |

### Breakpoints and motion

| Item | Value |
| --- | --- |
| Breakpoints | **One:** `min-width: 640px` (bigger score, more bottom padding). Layout is otherwise identical from 360 px to 1920 px: one centred column with the bottom nav still fixed at the bottom on desktop |
| Motion | Only the skeleton shimmer (1.4 s loop). No transitions, no hover styles, no score or ball animation |
| Reduced motion | `prefers-reduced-motion: reduce` switches every animation and transition off |

### Class names the markup relies on

Layout: `app`, `topbar`, `brand`, `bottom-nav`, `view-title`, `card`, `notice`, `badge` (with `data-tone` = live / wait / bad). Match: `score-card`, `team`, `score-big`, `slash`, `score-meta`, `chase`, `crease`, `over-strip`, `dot` (with `data-kind` = plain / four / six / wicket / extra), `feed`, `when`, `result`, `line`, `pending`, `summary-card`. Forms: `field`, `btn`, `btn secondary`, `chip`, `chips`, `choices`, `choice`, `row`. Tables: `table-wrap`, `num`, `data-me`. Chat and Ask: `log`, `msg`, `qa`, `answer` (with `data-source`). States: `skeleton`, `empty`, `error-state`, `error`, `ok`, `muted`, `small`, `sr-only`, `skip-link`.

---

## 7. UX problems

Severity: **High** hurts real use, **Medium** is noticeable, **Low** is polish.

### Performance and re-renders

| # | Problem | Evidence | Severity |
| --- | --- | --- | --- |
| P1 | **The whole app re-renders on every store change.** `App` subscribes to the entire live store (`useStore(live)`), nothing uses `memo`, `useMemo` or `useCallback`, and every screen gets the whole `snap` as a prop. A ball triggers at least two updates (the ball, then its commentary line), plus a third and a network call at the end of an over, a wicket or an innings break. Each update re-renders the active screen's whole tree: score card, over strip (filters all balls), 25 feed rows (copies and reverses the array), the screen-reader announcement (scans balls backwards) | **[code]** `App.jsx:20`, `liveStore.js` `set`, `MatchView.jsx` | Medium |
| P2 | Predict and Chat re-render on **every ball** although they only need leaderboard or chat. The chat list redraws all up to 100 messages per ball | **[code]** `ChatView.jsx:85`, `App.jsx:92-93` | Medium |
| P3 | Actual DOM work per ball is small: about 7 DOM mutation records per ball (79 in 9 s at 0.8 s per ball), 352 nodes on the Match screen. The cost is JavaScript render time, not DOM. CPU time on a real phone was **not measured** | **[measured]** | Info |
| P4 | Cost of page load on a slow network: 5 requests before anything shows, then the socket. Time-to-first-score on a real phone: **not measured** (22 ms on localhost) | **[code]**, **[measured]** | Info |

### Scrolling

| # | Problem | Evidence | Severity |
| --- | --- | --- | --- |
| S1 | **Feed inserts new balls at the top**, pushing everything down by one row (roughly 100 px) every ball. In Chrome, scroll anchoring hides it: while reading, the watched row stayed at the same screen position, but the page's scroll offset silently moved from 857 to 1509 px in 5 s. Safari does not support scroll anchoring, so the same page there will **jump** | Chrome **[measured]**. Safari **[inference]**, not tested | High |
| S2 | **Chat inside a scroll box inside a scrolling page** (max height 46% of the viewport): two scrollers on a phone, and the on-screen keyboard shrinks the viewport further **[inference]** | **[code]** `styles.css:159` | Medium |
| S3 | Chat follows new messages only while the reader is within 40 px of the bottom. Reading history is not disturbed (scroll position stayed at 0 when a message arrived). But **there is no "new messages" indicator**, so someone reading history does not know anything arrived | Behaviour **[measured]**. No indicator **[code]** `ChatView.jsx` | Medium |
| S4 | Switching screens does not reset the scroll position; it only moves keyboard focus to `<main>`. Whether the browser scrolls to the top depends on the browser | **[code]** `App.jsx:34-40`. Scroll result **[inference]** | Low |

### Navigation and structure

| # | Problem | Evidence | Severity |
| --- | --- | --- | --- |
| N1 | **No routes.** The URL is always `/`. No deep links, no sharing a screen, no working browser Back (it leaves the site). The page title never changes (`Krikbuzz Live`) | **[measured]** `location.href` and `document.title` unchanged after switching screens; **[code]** | High |
| N2 | **Screen state is lost when you switch tabs.** Each screen unmounts. A half-typed chat message, a chosen prediction bucket and the whole Ask answer history disappear | **[code]** `App.jsx:91-95` conditional rendering, state is local in each view | High |
| N3 | Account is only a small top-right button. After signing in from the Predict or Chat prompt you land on **Match**, not where you came from | **[code]** `App.jsx:95` `onDone={() => setView('match')}` | Medium |
| N4 | On desktop the same phone layout is used: one 720 px column, bottom nav fixed at the bottom of a wide window | **[code]** `styles.css:43`, one breakpoint | Medium |
| N5 | Hard-coded match id `demo`. The match list endpoint is unused, so there is no match picker | **[code]** `config.js:9` | Low |

### Confusing or missing feedback

| # | Problem | Evidence | Severity |
| --- | --- | --- | --- |
| C1 | **On every page load the badge goes "Connecting…", then "Reconnecting…", then "Live".** After the data loads the store sets `reconnecting` before the socket opens, so a first-time visitor is told it is reconnecting. On localhost it was too fast to see | **[code]** `liveStore.js:297`. Not observable locally | Medium |
| C2 | The "Reconnecting" state is only a small badge. The score keeps looking live | **[code]** | Medium |
| C3 | No match result or end-of-match moment. `matchEnd` is never read | **[code]** (grep: not found in `src`) | Medium |
| C4 | Prediction scoring rules (10 and 3 points) are shown only to logged-out fans. Locked overs simply vanish from the list, with no "over N is live, locked" display | **[code]** `PredictView.jsx:128` | Medium |
| C5 | Nothing tells a fan their prediction was scored (the table value changes from "waiting" to a number) | **[code]** | Medium |
| C6 | Commentary placeholder "Commentary on its way…" shows only on the two newest rows. An older row with no line shows nothing | **[code]** `MatchView.jsx:106` | Low |
| C7 | Commentary source (AI or template) is sent but not shown. Summaries do show an "AI"/"Auto" badge | **[code]** | Low |
| C8 | Only the batting team is named on the score card. The first-innings total is only implied by the target in the chase line. The first-innings score and wickets, and the other team, are not shown (the data is available, unused) | **[code]** | Medium |
| C9 | Chat messages have no time, no avatar, no "you" styling. Names are only accent-coloured | **[measured]** no `<time>` in a message | Low |
| C10 | The big score and this-over chips do not animate or highlight when something happens. Fours, sixes and wickets are marked only by a border or fill colour in the feed | **[code]** no transitions in CSS | Medium (design opportunity) |
| C11 | Error from `GET predictions/me` is swallowed. Fans see an empty list instead of an error | **[code]** `PredictView.jsx:98` | Low |

### Accessibility

Already in place (keep): skip link; focus moves to `<main>` on screen change; visible 3 px focus ring; labelled inputs with `aria-describedby` and `aria-invalid`; form errors focus the first bad field; polite live regions for connection state, chat, answers, and a derived announcement that only speaks wickets, boundaries, end of over and innings; tables with captions and `scope`; the score also has a spoken form ("38 for 3"); every ball chip has a text label; reduced-motion support; dark palette with strong text contrast.

| # | Problem | Evidence | Severity |
| --- | --- | --- | --- |
| A1 | Input, select and card borders are **1.50 to 1.65 : 1** against their background, below the 3:1 target for control boundaries. The edge of every text box is hard to see | **[measured]** | High |
| A2 | Suggestion chips are 42 px tall, below the common 44 px touch target. Nav labels are 13.6 px | **[measured]** | Low |
| A3 | Screen titles are inconsistent: Match has a hidden heading, the others have a visible `<h1>` | **[code]** | Low |
| A4 | The badge is a live region that announces every connection change, including the "Reconnecting…" flicker in C1 | **[code]** `ui.jsx` | Medium |
| A5 | Screen readers and the page title do not know which screen is active (no routes, constant title) | **[code]** | Medium |
| A6 | Not checked: a real screen reader (VoiceOver, TalkBack, NVDA), zoom to 200 percent, large text settings. I have no record of a test with a real screen reader | not tested | Unknown |

### Other

| # | Problem | Evidence |
| --- | --- | --- |
| O1 | No light theme. `color-scheme` is dark only | **[code]** |
| O2 | The app icon is a generated placeholder, not designed | **[code]** `public/icon-*.png` (visual quality not judged here) |
| O3 | The offline scorecard keeps only the last 30 balls. Installing the app on a real phone has not been tested | **[code]** `liveStore.js` `SAVED_BALLS` (line 22) |

---

## 8. Must not break

The redesign may change every pixel. It must keep this behaviour. Each item names the file and the test that guards it where one exists.

### Live data (`web/src/lib/liveStore.js`, tests in `src/test/liveStore.test.js`)

| Rule | Why |
| --- | --- |
| Keep `lastSeq`, the newest ball shown. **Every socket connection asks `since=<lastSeq>`** so the server replays exactly what was missed, in order, then goes live | This is the reconnect-replay answer for the walkthrough |
| A ball with `seq <= lastSeq` is a duplicate and is ignored | Exactly-once display |
| A ball with `seq > lastSeq + 1` means one was lost: **close the socket** so the next connection replays the gap. Never show it | No holes in the feed |
| On `resync`, reload the snapshot over HTTP | Cold or very late clients |
| Reconnect with exponential, jittered back-off (0.5 s up to 8 s, plus 0 to 1 s random). Reset after 5 s of stable connection | Thousands of phones must not reconnect in the same second |
| Watchdog: close a socket silent for 15 s (a ball arrives every 2.5 s). Reconnect at once on browser `online` and when the tab becomes visible | Dead connections in tunnels |
| Keep the last 80 balls in memory. A commentary line may arrive before or after its ball (`pendingCommentary`) | Feed correctness |
| Save the scorecard to `localStorage` key `krikbuzz.snapshot.v1` (at most every 5 s, and when the page is hidden). Show it with an "offline" notice if the first load fails | Offline bonus feature |
| Only the newest `start()` may connect (generation counter) | React StrictMode starts, stops and starts again in development |
| Refresh match detail only at end of over, wicket and innings end (debounced 300 ms), not on every ball | Avoids a request per ball |
| One socket for the whole app, opened in `App` and closed on unmount. Do not open one per screen | Server limits sockets per address |

### Auth (`web/src/lib/auth.js`, `api.js`, tests in `auth.test.js`, `account.test.jsx`)

| Rule |
| --- |
| Session in `localStorage` key `krikbuzz.session` (token and user). A token whose expiry has passed is dropped on load, with the "session expired" notice |
| Every request that carries a token and gets 401 signs the fan out, **only if it is still the current token** |
| The role comes from the server. The client only displays it (`Admin` badge). Never decide permissions on the client |
| Password minimum 4 characters. Email must look valid. Name is required on sign-up. 401 and 409 have friendly messages |
| `ApiError.status === 0` means the server was never reached |

### Predictions (`PredictView.jsx`, `lib/format.js` `openOvers`, tests in `format.test.js`)

| Rule |
| --- |
| Buckets are exactly `0-5`, `6-10`, `11+`. Body is `{ innings, over, bucket }` |
| The server counts overs from 0. The screen shows `over + 1` (`overNumber`) |
| Offer only overs **after** the one in progress. An over locks the moment its first ball (even a wide) is saved. After an innings ends, all overs of the next innings are open |
| One prediction per over: a picked over disables the button. On a 409, show the server's message and call `live.refreshDetail()` |
| "My predictions" refetches after sign-in and whenever new standings arrive. It is scoped to the current innings by the server |
| The leaderboard arrives by WebSocket (`leaderboard` message); the signed-in fan's row is highlighted by `userId` |

### Chat and Ask

| Rule |
| --- |
| Chat text 1 to 280 characters. 429 uses `retryAfterMs` for the countdown. 422 shows the moderation reason. The sender's own message is added locally and the broadcast copy is dropped by `id` |
| Keep "stick to bottom only if within 40 px" behaviour in the chat list (or replace it with something better that still never yanks a reader away from history) |
| Ask text up to 300 characters. Works without login (token sent when present). The four `source` values keep distinct, honest labels, especially `refusal` and `fallback` |
| Voice features stay feature-detected: hide the buttons when the browser lacks support. Speech language is `en-IN` (`lib/speech.js`) |

### Accessibility behaviours worth keeping

Focus moves to `<main>` on screen change; the announcement region speaks only notable balls and not every 2.5 s; every ball chip has a text alternative; forms keep label, hint and error wiring; the `Field` component's `aria-describedby` pattern; reduced-motion handling.

### Delivery constraints (easy to break by accident)

| Constraint | Detail |
| --- | --- |
| **Content-Security-Policy in the container** | `web/docker/nginx.conf` allows scripts and images only from the site itself (`script-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'`). **Web fonts from a CDN, remote images, analytics or inline scripts will be blocked in the container build** (the Vercel build has no such policy). Bundle fonts and images locally, or ask for the policy to be changed |
| Runtime config | `index.html` must keep loading `/config.js` as a plain script **before** the module script. `window.__KRIKBUZZ__` is how one container image is pointed at any backend |
| Service worker | Registered only in production. Caches `/`, the manifest, the two icons and `/assets/*`. If the build output names or the shell file list change, bump `VERSION` in `public/sw.js` |
| Backend address | Must be `https://` and `wss://` in production. A trailing space in the value once broke every request; `config.js` now trims it |
| Mobile first | Designed from 360 px. Safe-area padding is used for the bottom nav |
| Tests | 69 tests assert behaviour through labels and roles (for example the "Sign in" button, field labels, status text). Changing visible text or roles needs the matching test updates. The Predict, Chat and Match screens have **no** component tests, only the logic libraries do |

---

## 9. Not built yet, compared with the brief

The brief is `docs/BRIEF.md`. This lists gaps that touch the web client, and notes the backend where it matters.

| Brief item | Status in the web client | Gap |
| --- | --- | --- |
| Web client, mobile-first, with live scoreboard, ball-by-ball feed, predictions, leaderboard, chat, Ask | **Built** | See sections 5 and 7 for quality gaps |
| **M1** Auth and roles | Sign-up, login, logout, role badge. Roles enforced on the server | **No admin screen.** The brief's admin-only `POST /api/matches/:id/simulate` has no UI (not found in `web/src`) |
| **M2** Live feed, correct scoreboard | Built | Fall of wickets, extras and first-innings score are in the data but not shown |
| **M3** Realtime and replay | Built (see section 8) | none |
| **M4** Predictions and leaderboard | Built | No locked-over display, no "scored" feedback, no scoring rules for signed-in fans |
| **M5** Fan chat | Built | No timestamps, no new-message indicator, no draft kept across tabs |
| **M6** AI commentary and Ask | Commentary line shown per ball. Ask built | Commentary source not displayed |
| **M7** Product quality | Loading, empty and error states exist; keyboard and screen-reader basics done | Gaps in section 5. Not tested with a real screen reader. No component tests for Predict, Chat, Match |
| **G1** Two hub instances with Redis | Backend only, **not built** | Nothing in the client |
| **G2** AI innings summary with 3 highlights | Built. Shows only the **newest** summary | Earlier summaries (both innings, previous matches) are loaded but never listed |
| **Bonus** Push notifications for wickets | **Not built.** No push subscription code in the client and no `push` handler in `public/sw.js` | Whole feature, front and back |
| **Bonus** PWA offline scorecard | Built | Install flow not tested on a phone; the icon is a generated placeholder |
| **Bonus** Voice Ask | Built | Not tested with a real microphone, accent or Safari |

Not in the brief but visible as gaps while auditing: no match picker (list endpoint unused), no result screen, no light theme, no desktop layout, no routing or deep links.
