# Architecture

How Krikbuzz Live works, from the first ball to the phone in a fan's hand. This document describes the code as it is. When something is designed but not built, it says so.

**Contents:**
[1. The system in one picture](#1-the-system-in-one-picture) ·
[2. The life of one ball](#2-the-life-of-one-ball) ·
[3. Data](#3-data) ·
[4. The simulator](#4-the-simulator) ·
[5. The WebSocket hub and replay](#5-the-websocket-hub-and-replay) ·
[6. Predictions and the leaderboard](#6-predictions-and-the-leaderboard) ·
[7. Chat and moderation](#7-chat-and-moderation) ·
[8. The AI features](#8-the-ai-features) ·
[9. Accounts, security and limits](#9-accounts-security-and-limits) ·
[10. The website](#10-the-website) ·
[11. Packaging and deployment](#11-packaging-and-deployment) ·
[12. Testing](#12-testing) ·
[13. What fails, and what happens then](#13-what-fails-and-what-happens-then) ·
[14. Scaling: what is built and what is not](#14-scaling-what-is-built-and-what-is-not) ·
[15. Where things are](#15-where-things-are)

## 1. The system in one picture

```mermaid
flowchart TB
  subgraph Client["Browser (phone or laptop)"]
    UI["React screens<br/>Home · Match · Predict · Chat · Ask · Account"]
    Stores["Stores outside React<br/>live · auth · predictions · router"]
    SW["Service worker<br/>offline shell"]
    UI --- Stores
  end

  subgraph Proxy["In front (Caddy on a VM, or a Kubernetes ingress)"]
    TLS["HTTPS and WSS"]
  end

  subgraph Server["One Node.js process (server/src)"]
    direction TB
    App["Express app<br/>routes, auth, rate limits, static site"]
    Hub["WebSocket hub<br/>fan-out and replay"]
    Sim["Ball simulator<br/>one ball every 2.5 s"]
    Bus(("bus.js<br/>in-process events"))
    Com["Commentary"]
    Sum["Innings summaries"]
    Ask["Ask the match"]
    Mod["Chat moderation"]
    Sim --> Bus
    Bus --> Hub
    Bus --> Com
    Bus --> Sum
    Com --> Bus
    Sum --> Bus
    App --> Ask
    App --> Mod
  end

  DB[("Postgres<br/>users · matches · balls<br/>predictions · chat · summaries")]
  LLM["OpenAI-compatible LLM<br/>(Groq by default)"]

  Stores -- "HTTP /api" --> TLS
  Stores -- "WebSocket /ws" --> TLS
  TLS --> App
  TLS --> Hub
  App --> DB
  Hub --> DB
  Sim --> DB
  Com --> DB
  Sum --> DB
  Ask --> DB
  Com -.-> LLM
  Sum -.-> LLM
  Ask -.-> LLM
  Mod -.-> LLM
```

Four ideas hold the design together.

1. **Postgres is the truth.** Every ball is a row with a `seq` that only goes up. The network is allowed to lose messages, because anything a fan missed can be read back from the database in order.
2. **One process, one in-process bus.** The API, the hub, the simulator and the AI services share a process. A ball is saved to Postgres first, and only then announced on `bus.js`. Nobody ever hears about a ball that is not in the database.
3. **Our code computes, the AI phrases.** Scores, answers and commentary facts come from our code and the database. The AI turns facts into a sentence, and its output is checked before a fan sees it.
4. **Everything degrades.** Without an AI key, or when the AI is down or out of budget, every AI feature has a plain fallback. A ball always gets a line, and the match never stalls.

## 2. The life of one ball

```mermaid
sequenceDiagram
  autonumber
  participant Sim as Simulator (runner.js)
  participant PG as Postgres
  participant Bus as bus.js
  participant Hub as WebSocket hub
  participant Fan as Fan's phone
  participant Com as Commentary
  participant LLM as LLM

  Sim->>PG: BEGIN, lock the match row
  Sim->>Sim: engine.step() bowls one ball
  Sim->>PG: INSERT ball, UPDATE sim_state and last_seq
  Sim->>PG: if the over finished: score its predictions
  Sim->>PG: COMMIT
  Sim->>Bus: emit 'ball'
  Bus->>Hub: ball
  Hub->>Fan: {"type":"ball","seq":N,...} to every fan
  Bus->>Com: ball
  Com->>PG: save the built-in template line
  Com->>Hub: {"type":"commentary","ballSeq":N,...}
  Hub->>Fan: the line, at once
  Note over Com,LLM: when the over ends, and only while a fan is connected
  Com->>LLM: one call for the six balls
  LLM-->>Com: six lines
  Com->>Com: keep a line only if it passes checkLine for its own ball
  Com->>PG: replace the template with the AI line
  Com->>Hub: {"type":"commentary","ballSeq":N,...}
  Hub->>Fan: the AI line replaces the template
```

The ball is on the wire before commentary starts, so AI can never delay a ball. The ball message carries the full state after the ball: score, wickets, overs, target. A fan's scoreboard is therefore just the newest ball, and a replayed ball shows exactly what fans saw live.

## 3. Data

Postgres, six tables (`server/src/db/schema.sql`, applied on start-up, safe to run repeatedly). Overs are numbered from 0: ball 12.3 is in over 12, and the website shows `over + 1`.

```mermaid
erDiagram
  users ||--o{ predictions : makes
  users ||--o{ chat_messages : writes
  matches ||--o{ balls : has
  matches ||--o{ predictions : has
  matches ||--o{ chat_messages : has
  matches ||--o{ innings_summaries : has

  users {
    int id PK
    text email UK
    text password_hash
    text name
    text role "fan or admin"
  }
  matches {
    text id PK "demo"
    text team_a
    text team_b
    int overs
    int cycle "times the match has looped"
    int last_seq "newest ball"
    jsonb sim_state "lets the simulator resume"
  }
  balls {
    text match_id PK
    int seq PK "only goes up"
    int cycle
    smallint innings
    text batting_team
    int over_no
    bool legal
    text batter
    text bowler
    int bat_runs
    int extras
    text extra_type
    bool wicket
    int score_runs "innings total AFTER this ball"
    int score_wickets
    int legal_balls
    int target
    bool innings_end
    text commentary
    text commentary_source "ai or template"
  }
  predictions {
    int id PK
    text match_id
    int user_id
    int cycle
    smallint innings
    int over_no
    text bucket "0-5, 6-10 or 11+"
    int points "null until scored"
  }
  chat_messages {
    int id PK
    text match_id
    int user_id
    text text
  }
  innings_summaries {
    text match_id PK
    int cycle PK
    smallint innings PK
    text summary
    jsonb highlights "exactly three"
    text source
  }
```

Choices worth knowing:

- **`seq` is global to the match and continues across cycles.** It is never reused. `(cycle, innings, over_no)` says where a ball sits in the match; `seq` says where it sits in time.
- **Each ball stores the score after it.** The scoreboard is one row, not a sum. A test recomputes whole innings from the balls (`server/src/scorecard.js`) and checks that they agree with the stored snapshots.
- **`ball_in_over`** is the count of legal balls bowled in the over after this delivery, so a wide carries the same number as the ball before it. Overs are finished by their sixth legal ball, or by the innings ending first.
- **One prediction per fan per over** is a database unique key (`match_id, user_id, cycle, innings, over_no`), not a check in code, so two racing requests cannot both succeed.
- **The pool** has 10 connections. Opening a connection gives up after 5 s, and a query after 15 s (the client abandons it, and the database cancels it too). A connection lost while idle is replaced.

## 4. The simulator

`server/src/sim/` has two halves.

- **`engine.js` is pure.** `step(state, rng, config)` bowls one ball and returns the ball and the next state. There is no database and no clock. Give it a seeded random generator (`mulberry32`) and a match repeats exactly, which is how the tests check it. Outcomes are weighted (dot 34, single 28, four 11, six 6, wicket 5, wide 4, and so on). A team's innings ends after 10 overs, 10 wickets, or, in the second innings, when it passes the target.
- **`runner.js` does the saving.** `bowlBall` runs in one transaction: it locks the match row (`SELECT ... FOR UPDATE`), steps the engine, inserts the ball, updates `sim_state` and `last_seq`, and, if the ball finishes an over, scores that over's predictions. Only after `COMMIT` does it emit `ball` on the bus. A crash can never leave a ball without its `seq`, a `seq` without its ball, or an over half scored.

`startSimulator` bowls a ball every `BALL_INTERVAL_MS` (2,500 ms; the brief needs at least one every 3 s), shortening each wait by the time the last ball took so the rhythm does not drift. When the second innings ends, `step` returns a fresh state for the next cycle, and the roles swap: team A bats first in odd cycles, team B in even ones. The match loops forever. Because `sim_state` is saved with every ball, a restart resumes where it stopped.

**Exactly one process may run the simulator.** A second one would bowl a second ball every interval, and the match would run at double speed. `RUN_SIMULATOR=0` turns it off for a process that only serves fans, and the Helm chart refuses to render with more than one server replica.

`POST /api/matches/:id/simulate` (admin only) calls the same `bowlBall` for 1 to 50 extra balls.

## 5. The WebSocket hub and replay

`server/src/hub.js` serves `/ws?matchId=<id>&since=<seq>`. It uses plain `ws` and is attached to the same HTTP server as the API through the `upgrade` event.

### Messages

| `type` | Carries | Has `seq`, and is replayed? |
| --- | --- | --- |
| `ball` | One delivery and the state after it | Yes: `seq` only goes up |
| `commentary` | `ballSeq`, `text`, `source` (`ai` or `template`) | No. It uses `ballSeq` so a client watching `seq` never sees a number repeat. A second message for a ball replaces the first. |
| `chat` | A chat message | No: a fan gets recent chat over HTTP |
| `leaderboard` | The standings | No: a fan gets them over HTTP |
| `summary` | An innings summary | No |
| `resync` | `fromSeq`, a reason | Sent by the hub when a fan is too far behind |

### Joining without losing a ball

Every fan is in one of two modes.

- **catching up:** new live balls wait in a per-fan queue while the hub reads missed balls from Postgres.
- **live:** each ball is sent as soon as it arrives.

```mermaid
stateDiagram-v2
  [*] --> CatchingUp: socket opens, fan joins the list FIRST
  CatchingUp --> CatchingUp: read missed balls from Postgres (500 a page)
  CatchingUp --> Live: queue sent, skipping any seq already sent (one block, no await)
  Live --> CatchingUp: a ball arrives with a gap in seq
  Live --> [*]: socket closes, or the fan falls 1 MB behind
```

The order of events matters, and each step answers a bug found by a test.

1. **Join the list before any database call.** A ball saved between "the browser sees the connection open" and "the lookup finishes" lands in the fan's queue and is not lost. (A 1,000-fan run once lost 398 deliveries to exactly this gap.)
2. **Share the "newest ball?" lookup.** Connections that arrive at the same moment share one query, so a burst of 1,000 fans costs a handful of queries. A fan connecting live-only costs no replay query at all.
3. **Start a live-only fan just before the first queued ball**, not at the database's newest ball, or that queued ball would be skipped as old.
4. **Switch to live in one synchronous block.** From "send the queue" to `fan.mode = 'live'` there is no `await`, so a ball cannot fall into the gap.
5. **Check the sequence in live mode.** A ball is sent only if its `seq` is exactly one more than the last one sent. If the number jumps (a missed announcement), the fan goes back to catching up and the gap is read from Postgres.

### Limits that protect the server

| Limit | Value | Why |
| --- | --- | --- |
| Replay per reconnect | 2,000 balls, 500 a page | A fan further behind gets `resync` and reloads the scoreboard over HTTP, instead of one cold client pulling the history. |
| Open sockets per address | 200 (`MAX_WS_PER_IP`) | One client cannot hold every slot. Counted in the `upgrade` handler in the same step as the check. |
| Buffered bytes per fan | 1 MB | A fan too slow to keep up is dropped; they reconnect and replay. |
| Heartbeat | ping every 25 s | A phone in a tunnel never says goodbye; whoever does not answer is dropped. |
| Frame from the client | 4 KB, and any message closes the socket | The hub only pushes. |

`since` handling: absent or empty means live only (the socket stays open), a value past the newest ball is clamped to it, and anything that is not digits closes the socket with code 1008.

### The phone's half

`web/src/lib/liveStore.js` owns the one socket. It remembers `lastSeq`, asks for `since=<lastSeq>` on every connection, ignores any ball with a `seq` it already shows, and closes the socket if a ball skips ahead so that the next connection replays the gap. It reconnects with exponential back-off from 0.5 s to 8 s plus up to 1 s of random delay, so phones that lose signal together do not return in the same second. A watchdog closes a socket that has been silent for 15 s (a ball arrives every 2.5 s). It reconnects at once on the browser's `online` and when the tab becomes visible. On `resync` it reloads the snapshot over HTTP. See [section 10](#10-the-website).

## 6. Predictions and the leaderboard

`server/src/predictions.js` and `server/src/routes/predictions.js`.

- **Buckets:** `0-5`, `6-10`, `11+`, on a line. The right bucket scores 10, the bucket next to it scores 3, any other scores 0.
- **Locking.** A pick is accepted for any over of the current innings, or of the next one, that has no balls yet. An over locks when its first delivery, even a wide, is saved. `POST /predictions` takes the same `FOR UPDATE` lock on the match row that a ball takes, so "has this over started?" cannot change between the check and the insert. Answers: `409` for a finished innings, a started over, or a second pick for the same over.
- **Scoring** happens in the ball's own transaction, in one `UPDATE` for the whole over, when the over finishes. If an innings ends early (all out, or the chase is won), the later overs can never be bowled, so their predictions are settled at 0 instead of sitting unscored.
- **Leaderboard.** Points are summed per fan, ties share a rank, and the new standings are pushed to every fan as a `leaderboard` message after any ball that scored something. `GET /leaderboard` serves the same list, and `GET /predictions/me` returns a fan's picks for the current innings.

## 7. Chat and moderation

`server/src/routes/chat.js`, `server/src/services/moderation.js`, `server/src/ratelimit.js`.

A message goes through, in order: input check (1 to 280 characters), the rate limit, the match lookup, moderation, then the insert and the broadcast.

- **Rate limit:** a sliding window, 5 messages per 10 seconds per fan. It is a sliding window and not a fixed one, because a fixed window lets 5 through at 9.9 s and 5 more at 10.1 s. Rejected attempts are not recorded, so waiting out the window always works. Every attempt counts, including ones moderation will block. The reply is `429` with `Retry-After` and `retryAfterMs`.
- **Moderation, two layers.** First a word list, matched as whole words (so "Scunthorpe" is fine), instant and free. Then, if an AI is available and its budget allows, a classifier call. The AI layer fails open: if it is slow, down or answers nonsense, the word-list verdict stands. A blocked message gets `422` with a reason, and is never stored or broadcast.
- **Broadcast.** A clean message is inserted, then emitted on the bus as a `chat` message to every fan of the match.

## 8. The AI features

All four AI features go through one small client, `server/src/services/llm.js`, for any OpenAI-compatible API. Only the base URL, the key and the model names differ between providers. A failed call is an `LlmError` that carries the HTTP status and, for a `429`, how long the provider asked us to wait.

### The rules every feature follows

- **We compute, the AI phrases** (`services/facts.js`, `services/grounding.js`). The AI is given a fact sheet built from Postgres and told to use only that. `numbersIn` reads digits and number words ("six", "twenty-five"), and `ungroundedNumbers` lists any number in an AI text that is not in the facts. "A six" and "one four" name a boundary and are let through, because they are not statistics.
- **Budgets.** Each feature has a per-day and per-minute budget (`createBudget` in `ratelimit.js`), so the free tier is never exceeded. Commentary uses its own models and cannot use up the allowance Ask and moderation rely on.
- **Fallbacks.** No key, no budget, an error, or a reply that fails a check: the fan gets a plain, correct alternative.
- **Untrusted text never reaches the model raw.** Control characters and the tag forms we wrap text in are stripped, and text is cut to its length limit.

### Commentary (`services/commentary.js`, `services/commentaryCheck.js`)

1. When a ball is announced, a **template line** is written at once, using only numbers from that ball (a test checks this for every outcome), saved, and pushed.
2. In the default `over` mode, when an over finishes, **one AI call writes the whole over**. In `ball` mode there is one call per ball, for a paid plan. This is why a free plan (about 100 requests a day per model) covers about 25 minutes of play a day instead of about 4.
3. It only calls the AI **while at least one fan is connected**, with the commentary models (`openai/gpt-oss-20b`, then `openai/gpt-oss-120b`), inside the budget. A model that answers `429` is left alone until its reset time and the next model is tried.
4. A line is saved only if `checkLine` passes **for that ball**: it names that ball's batter or bowler, no other player or team, no number that is not in the data, the right runs and wicket, and no claim of a four, six, wicket or wide that did not happen. Anything else keeps the template.
5. The counts of AI and template lines, and the reason for each template, are logged and shown by `/api/health/details`.

### Ask the match (`services/ask.js`)

```mermaid
flowchart TD
  Q["Question (max 300 characters)"] --> Cache{"Same question,<br/>same ball?"}
  Cache -- yes --> Cached["Cached answer"]
  Cache -- no --> Scope{"Out of scope,<br/>injection, or<br/>unknown name?"}
  Scope -- yes --> Refuse["Fixed refusal<br/>source: refusal"]
  Scope -- no --> Direct{"Every word known<br/>and a handler matches?"}
  Direct -- yes --> Code["Answer written by code<br/>source: direct"]
  Direct -- no --> Budget{"AI available<br/>and in budget?"}
  Budget -- no --> Down["AI unavailable<br/>source: fallback"]
  Budget -- yes --> Call["AI gets the fact sheet and the quoted question,<br/>replies as JSON"]
  Call --> Check{"answerable, every number in the facts,<br/>every subject real, anchored, 400 characters at most"}
  Check -- pass --> Ai["AI answer<br/>source: ai"]
  Check -- fail --> Refuse
```

- **Direct answers** cover the score, top scorer, best bowler, wickets, run rate, target, last ball, fours and sixes, extras, and a named player's figures, and understand "this innings", "first innings" and team names. A question takes this path only if every word in it is known, so anything unusual falls through to the careful path.
- **The response** is `{ answer, source }`. The website uses `source` to label the answer honestly (from the match data, AI checked against the data, not in the match data, AI unavailable).
- **The cache** is per match and per ball: identical questions share an answer until the next ball.
- **Caps:** a global budget (35 AI answers a day, 10 a minute), at most 4 AI calls in flight, and 10 questions a minute per fan.
- **Known gap:** the number check proves a number exists in our data, not that it belongs to the right player. This is why code answers most questions.

### Innings summary (`services/summary.js`)

When an innings ends, our code computes the facts (top scorers, best bowler, biggest over, fall of wickets), the AI phrases three highlights, and the text is dropped unless every number in it is in the facts. Without the AI, a template writes it. It is saved once per `(match, cycle, innings)` and pushed as a `summary` message.

## 9. Accounts, security and limits

- **Passwords** are hashed with bcrypt (cost 10). A sign-up password needs 6 to 72 characters (bcrypt ignores anything past 72 bytes). Login accepts any length, so older accounts still work, and compares against a dummy hash for an unknown email so that the time taken does not reveal which emails exist.
- **Tokens** are JWTs that hold only the user id and last 24 hours. **The role is read from the database on every request**, so demoting an admin takes effect at once, and a token cannot carry a role of its own. Roles are enforced on the server (`requireRole`): a fan calling an admin route gets `403`.
- **Admins** come only from the server's `ADMIN_EMAILS`, never from a request.
- **Secrets.** In production the server refuses to start with a short, common or sample-looking `JWT_SECRET`.
- **HTTP hardening.** `helmet` with a content security policy (`connect-src` names `ws:` and `wss:`), a 10 KB body limit, and CORS with an allowlist (`CORS_ORIGINS`). Requests with no `Origin` header (curl, test scripts) are always allowed.
- **Rate limits.** Sign-up and login: 300 attempts a minute per address (a judge's 50 clients share one address). Public reads: 600 a minute per address. Chat: 5 per 10 s per fan. Ask: 10 a minute per fan. WebSocket: 200 sockets per address.
- **The real client address.** Behind a proxy, every request seems to come from the proxy. `TRUST_PROXY` says how many proxies there are, and the address is counted from the end of `X-Forwarded-For`, where a client's own forged entries cannot reach. `CLIENT_IP_HEADER` can name a header a CDN always sets.
- **Health.** `/api/health` returns exactly `{"status":"ok"}`, as the brief fixes it. `/api/health/details` says whether the AI key arrived, whether this process runs the simulator, and the commentary counts.

## 10. The website

React 19 and Vite, plain CSS in a few files (`web/src/styles/`), no UI library and no state library. The design is in [docs/redesign/DESIGN.md](docs/redesign/DESIGN.md), and a map of the code with the behaviour that must not break is in [docs/FRONTEND_AUDIT.md](docs/FRONTEND_AUDIT.md).

### State lives outside React

Four small stores, read with `useSyncExternalStore` through `web/src/lib/useStore.js`. A screen reads one part of a store with a selector and re-renders only when that part changes.

| Store | Holds | Notes |
| --- | --- | --- |
| `liveStore.js` | match, newest 80 balls, chat, leaderboard, summaries, connection status | Owns the one socket. Saves a snapshot of the scorecard to `localStorage` (at most every 5 s). |
| `auth.js` | token and user | `localStorage` key `krikbuzz.session`. A token whose expiry has passed is dropped, and a `401` on the current token signs the fan out. |
| `predictions.js` | the fan's picks, shared by Match and Predict | Signing out clears it. |
| `route.js` | which screen, scroll positions, where Account came from | The address is the screen: `#/match`, `#/predict`, and so on. |

`config.js` finds the backend (a `/config.js` file written when the container starts, then `VITE_API_URL`, then the same host). `api.js` is a thin `fetch` wrapper with error shapes.

### Screens and routing

The address hash is the screen, so Back, a shared link and a reload all work. **Every screen stays mounted** (React `Activity`) and only the current one is shown, so a half-typed message, a chosen range, the Ask history and each screen's scroll position survive a tab change. A hidden screen is out of the page and the keyboard order, and its effects are cleaned up, which is how the microphone and speech stop when the fan leaves Ask.

`#/home` is shown only to a browser that has not seen it and that arrived with no `#` part. Links to a screen skip it. Sign in and Create account open the account screen in the right mode, and after signing in the fan goes to Match; closing the screen goes back to where it was opened from.

### Keeping the screen calm

- **Derived data is computed by small pure functions with unit tests**, not inside components: live batters and bowler and who is on strike (`crease.js`), the over chapters (`feed.js`), the chase line (`chase.js`), when an over locks (`overs.js`), the number shown large on an Ask answer (`ask.js`).
- **A new ball re-renders only what it changed.** Rows of the feed are memoised, the chat list and the leaderboard do not re-render on every ball, and the pinned score bar reads the balls itself so the app shell does not.
- **The feed holds still while a fan reads.** When the top of the feed scrolls off screen, the list stops changing and a pill counts the balls that wait (`hold.js`). An `IntersectionObserver` tells the page when that flips, so there is no scroll listener.
- **Moments.** A SIX or a wicket takes over the score card for 1.7 s, but only when exactly one new ball arrives live after the one on screen (`moment.js`). Never for the first load, a replay, a dropped connection or a hidden page.
- **Motion** uses only `transform`, `opacity`, `clip-path` and stroke offset. The chapter and home-page numerals grow with scroll-driven CSS (`animation-timeline: view()`), with no JavaScript. `prefers-reduced-motion` turns every animation off.

### Layout

Phone first, one centred column of at most 480 px. From 1000 px wide: Match is two columns (the live score on the left, summary and feed on the right), Predict and Ask are two columns, and Chat is one wide column. The tab bar is a pill centred on the window. Nothing below 1000 px changes.

### Offline and installable

`web/public/sw.js` caches the page shell, the manifest and the icons, and handles only this site's own files, never the API or the socket. Bump `VERSION` to drop an old cache. The app opens with no network, and the live store shows the last saved scorecard with a note of its age. The manifest has `any` and `maskable` icons, so the site installs as an app.

### Voice

`speech.js` feature-detects speech recognition and speech synthesis (language `en-IN`). The buttons are hidden where the browser lacks them. It stops on leaving the Ask screen.

## 11. Packaging and deployment

```mermaid
flowchart LR
  Dev["git push to main"] --> CI
  subgraph CI["GitHub Actions: ci-cd.yml"]
    direction TB
    S1["1 Checks<br/>lint, secret scan, Helm validate, dependencies"]
    S2["2 Tests<br/>server (real Postgres), website tests and build"]
    S3["3 Images<br/>build, smoke test, vulnerability scan<br/>install the chart in a real cluster"]
    S4["4 Publish<br/>images and chart to ghcr.io"]
    S1 --> S2 --> S3 --> S4
  end
  S4 --> GHCR[("ghcr.io/cheetos-gif<br/>krikbuzz-server<br/>krikbuzz-web<br/>charts/krikbuzz")]
  GHCR --> Argo["Argo CD or a manual helm upgrade"]
  Argo --> K8s["Kubernetes cluster"]
  GHCR --> VM["Optional: Docker Compose on a VM"]
```

**Two images** (`server/Dockerfile`, `web/Dockerfile`):

- **`krikbuzz-server`** is built from the repository root. It builds the website in a first stage, then copies the built files into `/app/public` and sets `WEB_DIR` to it. One address then serves the page, `/api` and `/ws` (`server/src/site.js`, mounted after every `/api` route so it can never answer an API address). It runs as the non-root `node` user, under `tini`, with a health check on `/api/health`.
- **`krikbuzz-web`** is the website alone, served by non-root nginx on port 8080. It reads its backend addresses when the container starts (`API_URL`, `WS_URL` written to `/config.js`), so one image serves every environment.

**Kubernetes** (`deploy/helm/krikbuzz`, plain manifests in `deploy/k8s`). The chart has a server Deployment with **one replica and the `Recreate` strategy** (a rolling update would briefly run two simulators), Postgres as a StatefulSet with a 5 Gi volume (or an external database), a ConfigMap and Secrets (or an existing Secret), an Ingress for the page, `/api` and `/ws`, optional network policies, and a values schema. The chart fails to render if `server.replicaCount` is above 1, and CI checks that it still does. Its `appVersion` is the image tag, so installing a chart installs the images published in the same run.

**One machine:** `deploy/docker-compose.yml` runs Postgres, the app and Caddy for HTTPS and WSS (a browser page served over HTTPS cannot open a `ws://` socket). `docs/DEPLOY.md` has the steps.

The deploy stages in the pipeline (to a VM over SSH, or to a cluster) are off until variables are set. In the current setup, a cluster reads the chart and the images from `ghcr.io` and updates by itself when a new image is published. See [docs/CICD.md](docs/CICD.md) and [docs/DEPLOY.md](docs/DEPLOY.md).

## 12. Testing

| Area | Tests | What they prove |
| --- | --- | --- |
| Server (`server/test/`, 330) | API contract, auth and roles, balls and paging, the engine (seeded), scorecard recomputation against stored snapshots, predictions (locking, scoring, uniqueness), chat and rate limit, the hub (replay, the join gap, queue order, gap recovery, limits), the database failing, configuration, and the site and proxy behaviour | The contract the judges use, and the failure cases |
| AI (`ask.test.js`, `commentary*.test.js`, `grounding.test.js`, `llm.test.js`, `budget.test.js`, `summary.test.js`) | 32 tricky questions against eight misbehaving fake AIs (one invents numbers, one names a stranger, one obeys an injection, one jokes, one rambles, one is down, ...), every template line, model fallback on `429` | Every answer is a refusal or uses only numbers from our data. Removing a check one at a time makes the suite fail. |
| Website (`web/src/test/`, 252) | The live store (duplicates, gaps, back-off, offline), the feed and its hold, the router and home page, sign in, the screens, speech and the icons | The behaviour that must not break |

The tests use `node --test` and supertest on the server and Vitest with Testing Library on the website. They run against a real Postgres and a fake AI server (`server/test/fakeGroq.js`), so no test calls a real AI. Load tests live in `server/scripts/load-test.mjs`, and their results are in [docs/evidence/](docs/evidence/).

## 13. What fails, and what happens then

| Failure | What happens |
| --- | --- |
| A fan's network drops | The phone reconnects with back-off and `since=<lastSeq>` and gets every missed ball once, in order. Offline, it shows the last saved scorecard. |
| A broadcast is missed in the server | The next ball has a gap in `seq`; the hub reads the gap from Postgres for that fan. |
| A fan is too far behind to replay (more than 2,000 balls) | The hub sends `resync`; the phone reloads the scoreboard over HTTP. |
| A fan is too slow to keep up | The server drops the socket at 1 MB buffered; the fan replays on reconnect. |
| A phone dies silently | The hub's ping gets no answer and the socket is dropped. The phone's own watchdog closes a socket silent for 15 s. |
| The database goes away | The pool gives up on connections after 5 s and queries after 15 s, replaces lost idle connections, and the simulator logs the failed ball and tries again on the next tick. Tests cut a connection and check that the process survives and the pool recovers; CI also stops the database inside a real cluster and checks that the match rides it out. |
| The server restarts | `sim_state` and `last_seq` are in Postgres, so the match resumes. Fans reconnect and replay. |
| The AI is down, slow, out of budget, or answers wrongly | Commentary keeps its template line, Ask answers from code or refuses, summaries use a template, moderation falls back to the word list. The match is never held up. |
| An AI provider answers `429` | That model is left alone until its reset time and the next commentary model is tried. |
| Too many requests | `429` with `Retry-After`, on chat, Ask, sign-in and the socket count. |

## 14. Scaling: what is built and what is not

**Built:** bounded replay and `resync`, one shared lookup for a crowd of new connections, a cap on sockets per address, heartbeat, a drop for slow fans, text made once per ball and sent to every socket, paged `GET /balls`, budgets and fallbacks for every AI feature, and `bus.js` as the single place a ball is announced.

**Measured**, on one laptop, with the test program, the server and Postgres sharing it (latency is from "ball saved" to "fan received", corrected for clock difference):

| Fans | p50 | p99 | Missing, repeated or late | Replay after being cut off for 8 s |
| --- | --- | --- | --- | --- |
| 50 | 23 ms | 55 ms | none | 10 of 10 |
| 1,000 | 57 ms | 158 ms | none | 100 of 100 |
| 3,000 | 127 to 148 ms | about 358 ms | none (in two of three runs) | 300 of 300 |

One 3,000-fan run failed and the cause was not proven. A run against the live address with 50 fans lost and reordered nothing, but in each run one delivery arrived more than a second late. Both are described honestly in [docs/evidence/](docs/evidence/) and [docs/DESIGN_DECISIONS.md](docs/DESIGN_DECISIONS.md).

**What breaks first at 100,000 fans, in order:** the single process that sends to every socket (straight-line growth from our runs crosses one second at about 8,000 fans, an estimate); a reconnect storm against a 10-connection database pool; chat volume (10,000 messages a second, each sent to 100,000 sockets); state that lives in one process (rate limits and the Ask cache); and the AI free tier, which degrades quality and does not break the app.

**The design for it, not built:** one server copy for each 8,000 fans or so, joined by Redis pub/sub at the one place balls are announced (`bus.js`); the newest balls kept in memory so replays rarely touch the database; rate limits and the Ask cache moved to Redis; and exactly one simulator, chosen by a Postgres advisory lock. The development `docker-compose.yml` starts a Redis container, but the code does not use it yet. Until this is built, the server must run as one replica.

## 15. Where things are

```
server/
  src/
    index.js            starts everything; app.js builds the Express app; config.js reads every setting
    hub.js              WebSocket hub: fan-out, replay, limits
    bus.js              in-process events: 'ball' and 'message'
    store.js            reading balls (paged), the ball row shape
    predictions.js      buckets, scoring, leaderboard
    scorecard.js        recompute an innings from its balls
    auth.js, net.js, ratelimit.js, site.js
    sim/                engine.js (pure), runner.js (saves and announces), teams.js
    routes/             auth, matches, predictions, chat, ai
    services/           llm, facts, grounding, ask, commentary, commentaryCheck, summary, moderation, text
    db/                 schema.sql, pool.js (pool, waiting for the database, migrate)
  test/                 330 tests, and fakeGroq.js
  scripts/              load-test.mjs
web/
  src/
    App.jsx             the shell: routing, tab bar, notices, the opening
    views/              Home, Match, Predict, Chat, Ask, Account
    components/         ScoreCard, BallFeed, Crease, QuickPredict, Opening, Mascot, ...
    lib/                liveStore, auth, predictions, route, api, config, speech, and the pure helpers
    styles/             tokens, base, shell, components, match, feed, views, auth, moments, opening, home, wide
    test/               252 tests
  public/               service worker, manifest, icons
deploy/                 docker-compose.yml, Caddyfile, helm/krikbuzz, k8s
docs/                   BRIEF, PLAN, DESIGN_DECISIONS, DEPLOY, CICD, FRONTEND_AUDIT, evidence/, redesign/
.github/workflows/      ci-cd.yml
```
