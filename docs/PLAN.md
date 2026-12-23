# Krikbuzz Live: architecture and build plan

Dec 21, 2026 · @Chitrita

## The big picture

We ship one Node.js server, one Postgres database, one Redis and one React website at a single public link, with Sunday 27 December kept for a mock walkthrough and the 8 PM submission.

In plain terms, the app has five moving parts:

1. **A fake match that never stops.** A small program we write (the *simulator*) bowls a ball every 2.5 seconds for the match with id `demo`. When a match ends, a new one starts. Each ball is saved to the database with a number called `seq` (1, 2, 3, ...) that only ever goes up.
2. **A database that remembers everything.** Users, every ball, every prediction and every chat message live in Postgres. If the server restarts, nothing is lost and the match carries on from where it stopped.
3. **A broadcaster.** The moment a ball is saved, the server pushes it to every fan’s phone over a *WebSocket* (a connection that stays open, so the server can talk first instead of waiting to be asked).
4. **An API** (normal web requests) for everything a fan *does*: sign up, log in, predict, chat, ask a question.
5. **An AI helper** (Groq) that writes one line of commentary per ball, checks chat messages for abuse, answers “Ask the match” questions, and writes a summary when an innings ends. The AI is always a helper on the side: if it is slow or down, the match still runs.

The golden rule of the whole design: **the database is the source of truth, and `seq` is how everyone agrees on what they have seen.** Every hard question in the walkthrough comes back to this.

## Architecture

```
                 Fans' phones: React website (PWA)
        scoreboard, ball feed, predict, leaderboard, chat, Ask
              |                                   ^
              | HTTP requests                     | balls pushed live (WebSocket)
              v                                   |
 +-------------------- Node.js server (one or two copies) --------------------+
 |  [API (Express)]         [WebSocket hub]            [Simulator]            |
 |  login, predict,         pushes every ball,         a ball every 2.5 s,    | ---> [Groq AI]
 |  chat, ask               replays missed ones        one leader only        |      commentary, Ask,
 +-------|-------------------------^--------------------|-------------|-------+      moderation, summary
         |                         |                    |             |              (never blocks a ball)
         | read/write, replay      | 3. every copy      | 2. publish  | 1. save ball + seq
         |                         |    hears it        v             v
         |                    [Redis pub/sub] <---------+       [Postgres]
         +------------------------------------------------->   source of truth: users,
                                                                balls with seq, predictions, chat
```

The life of one ball, following the numbers in the picture: (1) the simulator saves the ball and its `seq` in Postgres; (2) it publishes “new ball” on Redis; (3) every server copy hears it and the WebSocket hub pushes it to its connected fans. Commentary is requested from Groq after the push, so the AI can never delay a ball.

| Component | Its one job | Lives in |
| --- | --- | --- |
| Website | Show the match and let fans act. Remembers the last `seq` it saw. | `web/` (React) |
| API | Handle every request a fan makes, check login and role, validate input. | `server/src/routes/` |
| WebSocket hub | Keep a list of fans per match; send each new ball to all of them; replay missed balls on reconnect. | `server/src/hub.js` |
| Simulator | Bowl the demo match forever. Only one copy runs it at a time. | `server/src/sim/` |
| AI services | Commentary, moderation, Ask, innings summary, each with a non-AI fallback. | `server/src/services/` |
| Postgres | Store everything. The single source of truth. | Hosted database |
| Redis | Pass messages between server copies, and share chat rate-limit counts. | Hosted Redis |

## Tech stack and why

Every choice below favours what is simplest to build in five days and easiest to explain out loud.

| Piece | Choice | Why this one |
| --- | --- | --- |
| Server | Node.js 22 + Express | One language (JavaScript) for server and website. Express is the most common, best-documented web framework. |
| Realtime | `ws` library (plain WebSockets) | The test talks raw WebSocket to `/ws`. Socket.IO adds its own protocol on top, which would break that test. |
| Database | Postgres | Balls, predictions and users are related tables. Postgres gives us unique constraints (no double predictions) and ordered queries by `seq` for free. |
| Scaling bus | Redis pub/sub | Lets two server copies share every ball (G1). Optional: without it the app runs as one copy. |
| Website | React + Vite | Fast to build screens, huge community. Built into static files the same server hands out, so one deploy covers everything. |
| AI | Groq (OpenAI-compatible API) | Free tier and very fast replies, which matters for live commentary. Two models: a small fast one for commentary and moderation, a larger one for Ask and summaries. |
| Auth | bcrypt + JWT | bcrypt stores passwords as one-way hashes. A JWT is a signed token the phone sends with each request, so the server knows who is asking. |
| Tests | Node’s built-in test runner + supertest | No extra framework to learn. supertest calls our API in-process. |
| Hosting | Deferred | Needs to keep one process awake 24/7 and support WebSockets. Shortlist: Railway, Render (paid), Fly.io. |

One server process does the API, the WebSocket hub and the simulator. That is deliberate: fewer moving parts to deploy and debug this week, with a clear story for how to split them later.

## Data model

Six tables hold everything, and the `balls` table is the heart of the app.

| Table | One row is | Key columns | The rule it enforces |
| --- | --- | --- | --- |
| `users` | A fan or admin | email (unique), password\_hash, name, role | Role is `fan` or `admin`, checked by the database itself. |
| `matches` | A match, e.g. `demo` | id, teams, cycle, sim\_state | `cycle` counts how many times the demo match has looped. `sim_state` lets the simulator resume after a restart. |
| `balls` | One delivery, legal or not | match\_id + seq (primary key), innings, over, runs, extras, wicket, score after this ball | A seq can never repeat. Each row stores the score *after* that ball, so the scoreboard is one row read and correct to the ball. |
| `predictions` | One fan’s guess for one over | user, cycle, innings, over, bucket, points | Unique on (match, user, cycle, innings, over): the database itself refuses a second prediction, even if two requests race. |
| `chat_messages` | One chat message that passed moderation | user, text, time | Only clean messages are stored. |
| `innings_summaries` | The AI summary of a finished innings | summary, 3 highlights, source | One per innings (G2). |

Three details worth remembering for the walkthrough:

- **Legal vs illegal balls.** Wides and no-balls are stored (they have a seq and add runs) but do not count towards overs. Overs are computed from `legal_balls`, so 3.2 means 3 overs and 2 legal balls.
- **Overs are numbered from 0**, like cricket notation: the first over is over 0, and ball 12.3 is in over 12. Predictions use the same numbering.
- **Score snapshots.** We could add up every ball each time someone loads the scoreboard, but storing the running total on each ball means the answer is always one lookup, and a replayed ball shows the exact score fans saw live.

## How each requirement works

Each requirement maps to one small piece of server code plus one screen, so we can build and test them one at a time.

### M1 Auth and roles (10 pts)

- **Sign up** hashes the password with bcrypt (cost 10) and stores it. We never store or log the real password.
- **Log in** checks the hash and returns a signed JWT token plus the user. The phone sends it as `Authorization: Bearer <token>` on every request.
- **Roles are checked on the server**, never trusted from the browser. A small check (`requireRole('admin')`) runs before admin routes. The user’s role is read from the database on each request, so demoting someone takes effect at once.
- **Admins** are set by an `ADMIN_EMAILS` setting on the server, not by anything a user can send. Wrong token: 401. Right token, wrong role: 403.
- Basic hardening: login rate limit, email and password validation, secure headers (helmet).

### M2 Live feed and scoreboard (12 pts)

- The simulator decides each ball from realistic odds (dots, singles, fours, sixes, wickets, wides, no-balls, leg-byes), rotates strike on odd runs and at over end, changes bowler each over, and ends an innings at 10 wickets, all overs bowled, or the target reached.
- Saving a ball and saving the simulator’s state happen in **one database transaction**, so a crash can never leave a ball without its seq or a seq without its ball.
- Scoreboard: runs, wickets, overs (legal balls only), run rate = runs × 6 ÷ legal balls, plus target and required rate in the chase. Batter and bowler figures are computed from the balls table.
- `GET /api/matches/:id/balls?since=<seq>` returns every ball after that seq, in order.

### M3 Realtime (20 pts, the biggest single area)

- Fans connect to `/ws?matchId=demo&since=<seq>`. Each instance keeps a list of connected fans per match.
- When a ball is saved, the server turns it into text **once** and sends that same text to every fan. Fifty fans cost almost nothing; this is how we stay well under 1 second.
- Reconnect replay is explained step by step in the walkthrough section below.
- A heartbeat ping every 25 seconds drops dead connections (a phone in a tunnel), and a fan whose connection is too slow to keep up is disconnected so they reconnect and replay, instead of slowing everyone else.

### M4 Predictions and leaderboard (15 pts)

- During over N, fans can predict any over of the current innings that has **not started yet** (usually N+1). Buckets: `0-5`, `6-10`, `11+` runs.
- **Locking:** the server refuses (409) a prediction once the first ball of that over is saved. The check and the insert happen in one transaction that also locks the match row, so a prediction cannot sneak in during the ball being saved.
- **One per fan per over:** the database unique constraint refuses duplicates (409), even if a fan double-taps.
- **Scoring:** when an over ends, we count its runs (extras included), score every prediction for that over in one update: 10 for the right bucket, 3 for the bucket next to it, 0 otherwise. Then we push the new leaderboard to everyone.

### M5 Fan chat (10 pts)

- `POST /chat` needs login. Order of checks: length (1 to 280 characters), rate limit, then moderation.
- **Rate limit:** at most 5 messages per 10 seconds per fan, counted in a sliding window (in Redis when we run two copies, so the limit holds across both). Over the limit: 429 with how long to wait.
- **Moderation:** a quick word-list check first (instant, catches obvious abuse), then the fast Groq model classifies the message as allowed or blocked. Blocked: **422** with a reason, and the message is never stored or broadcast. If Groq is down, the word list still applies.
- Clean messages are saved and pushed over the same WebSocket as balls.

### M6 AI features (18 pts)

- **(a) Commentary, never blocking:** the ball is saved and broadcast first. Only then is it queued for Groq, which gets that ball’s data only (batter, bowler, runs, wicket, score). When the line comes back, we save it and send a small `commentary` message with the ball’s seq, and the phone attaches it to that ball. If Groq is slow, rate-limited or down, a built-in template writes the line instead, so every ball still gets one.
- **(b) Ask the match:** described in the walkthrough section below (how we stop invented numbers).

### M7 Product quality

- Mobile-first layout (designed for a 360 px phone first, then widened), loading skeletons, friendly empty states (“No predictions yet”) and error states with a retry button.
- Keyboard and screen reader basics: real buttons and labels, visible focus, the live score in an `aria-live` region so screen readers announce new balls politely, good colour contrast.

### G1 Two instances with Redis (good to have)

- Run two copies of the server behind the host’s load balancer. Fans may connect to either.
- Only **one** copy runs the simulator, chosen with a Postgres lock (`pg_try_advisory_lock`). If that copy dies, the other takes over within seconds.
- The simulator publishes each ball to Redis, and **both** copies receive it and send it to their own fans.

### G2 Innings summary (good to have)

- When an innings ends, we compute the facts (top scorers, best bowler, biggest over, fall of wickets) and ask Groq for a short summary with exactly 3 highlights, using only those facts. Saved once, pushed to fans, shown as a card.

### Bonuses, in your chosen order

1. **PWA with offline scorecard:** an app manifest plus a service worker. The last scorecard is cached, so opening the app with no network shows it with an “offline, last updated at” note.
2. **Voice Ask:** the browser’s built-in speech recognition fills the question box; the answer can be read aloud. No server change needed.
3. **Wicket push notifications:** Web Push with VAPID keys. A fan opts in, and the server sends a push on every wicket.

Candidate touches if time allows: momentum bar (runs in the last 3 overs vs the innings rate), a “while you were away” card after a replay of more than 6 balls, ball animations for 4s, 6s and wickets, and prediction streaks on the leaderboard.

## The three walkthrough questions

These answers become the design decisions doc. Each one should be sayable in under a minute, then backed by a test you can show.

### 1. How does a reconnecting fan get missed balls?

The phone always remembers the last `seq` it showed. When it reconnects it asks for `/ws?matchId=demo&since=41`. The server then:

1. Adds the fan to the match’s list straight away, but in **catching up** mode: new live balls are put in a waiting queue for this fan instead of being sent.
2. Reads every ball with seq greater than 41 from Postgres, oldest first, and sends them.
3. Sends the queued live balls, **skipping any it already sent** in step 2 (same seq).
4. Switches the fan to live mode.

Why the queue matters: without it, a ball bowled while we were reading the database could be missed (gap) or sent twice. With it, every ball arrives exactly once, in order. As a safety net, if a live ball ever arrives with a gap (seq 50 when the fan last got 48), the server re-reads from the database for that fan. So correctness never depends on the network or Redis behaving; it only depends on the database, which is the source of truth.

**Proof to show:** an automated test that disconnects a client, lets 5 balls pass, reconnects with `since`, and checks it got every seq exactly once, in order.

### 2. How do you stop the AI from inventing stats?

Four layers, each simple:

1. **We compute, the AI only phrases.** Before calling Groq, our code builds a fact sheet from the database: score, run rate, every batter’s runs and balls, every bowler’s figures, partnerships, fall of wickets. The AI is given only this sheet.
2. **Strict instructions.** Answer only from the fact sheet, copy numbers exactly, and if the answer is not in it, reply with a set refusal (“I can only answer from this match’s data”).
3. **Number check after the AI answers.** Our code pulls every number out of the answer and checks each one appears in the fact sheet. Any unknown number and we throw the AI answer away and return a safe answer or the refusal instead.
4. **Common questions skip the AI.** “Who is the top scorer?”, “What’s the score?”, “Best bowler?” are answered directly by code, so the most-asked questions are exact and instant.

Commentary follows the same idea: the AI sees only one ball’s data, and the same number check applies.

**Proof to show:** a test suite of tricky questions (“How many sixes did Virat hit?”, “What will the final score be?”, “Who won the 2011 World Cup?”) where every answer must be a refusal or contain only numbers from our data.

### 3. What breaks first at 100,000 fans?

In order, with what we would do about each:

1. **One server’s connections and sending.** One Node process can hold tens of thousands of idle sockets, but sending each ball to 100,000 of them takes real CPU time. Fix: many hub copies behind a load balancer, which our Redis design already supports, about 10,000 to 20,000 fans per copy.
2. **Reconnect storms.** If a network blip drops 100,000 fans at once and they all reconnect and replay from Postgres together, the database is hammered. Fix: random delay before reconnecting on the phone (we already plan this), and keep the last few hundred balls in Redis or memory so replays rarely touch Postgres.
3. **The AI bill and rate limits.** Commentary is one call per ball whatever the audience size, so it scales fine, but Ask and moderation grow with fans. Fix: cache identical questions per ball, moderate with the word list first, and queue or shed AI work under load.
4. **Chat volume.** 100,000 fans at 5 messages each per 10 seconds is far too much for anyone to read. Fix: sample or slow-mode the chat, or split it into rooms.
5. **Redis pub/sub itself** is fine at one ball every 2.5 seconds; it is many messages times many instances that costs, so chat would move to sharded channels first.

**Proof to show:** our load test results for 50 and for a few thousand simulated fans on one instance, with timings.

## Testing and evidence plan

Every must-have gets an automated test whose output we save as evidence in the repo’s `docs/evidence/` folder.

| Test | What it proves | Kind |
| --- | --- | --- |
| Contract tests | Every route in the brief answers with the exact shape the judges’ tests expect (health, signup, login, matches, balls?since, predictions, leaderboard, chat, ask, simulate) | API, against a real test database |
| Roles | No token: 401. Fan calling simulate: 403. Admin: 200 | API |
| Simulator rules | Wides and no-balls don’t count as legal balls, strike rotates correctly, innings ends at 10 wickets / all overs / target | Unit, seeded random so results repeat |
| Scorecard check | Replays a whole simulated match and recomputes runs, wickets, overs and run rate from scratch, comparing to every stored snapshot | Unit + DB |
| Prediction rules | Locked once the over starts (409), no second prediction (409), scoring 10 / 3 / 0, leaderboard order | Unit + API |
| Chat | 6th message inside 10 s gets 429, abusive text gets 422 and is never broadcast | API |
| Reconnect replay | Disconnect, miss 5 balls, reconnect with `since`: every seq once, in order, then live | WebSocket |
| Load test | 50 clients (and then 1,000+) on the live link, measuring time from ball saved to ball received, reporting worst and 99th-percentile latency | Script run against the deployed app |
| Ask guardrails | 20+ tricky questions; answers are refusals or contain only numbers from the fact sheet | Unit with a fake AI + a live run with Groq |
| Two instances | Two servers + Redis locally: a fan on each copy receives every ball | Integration |

Tests run on every push through GitHub Actions, with a real Postgres and Redis inside the test run, so the green tick on each commit is itself evidence. Commits will be small and well-described, one feature at a time, because commit history is part of the Engineering score.

## What is done (as of Tue 22 Dec)

The server and the website are both built and tested: **167 server tests and 28 website tests pass**,
and every mandatory requirement has working code behind it. What is left is deployment and proof.

| Requirement | Marks | State | Proof |
| --- | --- | --- | --- |
| M1 Auth and roles | 10 | **Done** | bcrypt + JWT, role read from the database on every request, admin-only `/simulate`. `test/auth.test.js` |
| M2 Live feed and scorecard | 12 | **Done** | Ball + simulator state in one transaction; a whole match is recomputed and compared to every stored snapshot. `test/simulator.db.test.js` |
| M3 Realtime | 20 | **Code done, unproven on a live link** | Reconnect replay, bounded at 2,000 balls with a `resync`; 50 fans under 1 s locally. `test/ws.test.js`. Still needs the judges' test against a public URL |
| M4 Predictions and leaderboard | 15 | **Done** | Locked under the same row lock a ball takes; unique constraint stops double predictions; 10/3/0 scoring inside the ball's transaction. `test/predictions.test.js` |
| M5 Fan chat | 10 | **Done, AI layer untested live** | Sliding window 5 per 10 s, word list + AI moderation, 422. `test/chat.test.js` |
| M6 AI commentary and Ask | 18 | **Done, running on fallbacks** | Grounding check, 4 guardrail layers, 32 tricky questions against 8 misbehaving fake AIs. No API key yet, so every answer is currently a template or a direct answer |
| M7 Product quality | — | **Built, browser-tested** | React + Vite client in `web/`: scoreboard, feed, predictions, leaderboard, chat, Ask, sign in. 28 tests. Checked at 360 px in real Chrome: no sideways scroll, keyboard path, labelled fields, live regions. Not yet deployed to Vercel |
| G1 Two instances + Redis | — | **Not started** | The `bus` seam and `RUN_SIMULATOR=0` are ready for it |
| G2 Innings summary | — | **Done** | Exactly 3 highlights, grounded, stored once. `test/summary.test.js` |
| Bonus: PWA offline scorecard | +30 (shared) | **Built, browser-tested** | Manifest, icons, service worker for the app shell, last scorecard saved on the device. Chrome reports no installability errors; with the network cut, a reload still opens the app and shows the scorecard. Needs checking on the live Vercel URL |
| Bonus: voice Ask | +30 (shared) | **Built** | Speak a question, hear the answer. Tested in real Chrome with a stand-in recogniser; **not yet tried with a real microphone** |
| Bonus: wicket push notifications | +30 (shared) | **Not started** | Web Push with VAPID keys; the riskiest bonus |

Also missing: deployment, `docs/DESIGN_DECISIONS.md`, `docs/evidence/`, the load-test script,
and the CI workflow.

A security and contract review on 21–22 Dec fixed: a weak JWT secret, unbounded ball replay,
auth rate limits too low for a 50-client run, missing CORS, 201 where 200 is safer, an empty
`since` closing the socket, commentary reusing the `seq` key, and unbudgeted AI calls.

## Day-by-day plan to submission

Ordered by marks at risk: the website first because it gates the 20-mark realtime test and every
bonus, then deployment, then the rest. Each day ends with a review, a `WALKTHROUGH.md` section and
5 practice questions.

| Day | Build | Skill to use | Done when |
| --- | --- | --- | --- |
| **Tue 22** (today) | Review and fixes (done). Website part 1: Vite + React app, scoreboard, ball feed with commentary, live WebSocket with reconnect and replay, loading/empty/error states | `react-patterns`, `frontend-patterns` | Balls appear on a phone-sized screen and survive a dropped connection |
| **Wed 23** | Website part 2: sign up and log in, predictions, leaderboard, chat, Ask the match. Accessibility pass. Browser-verified end to end | `frontend-a11y`, `webapp-testing` | Every mandatory feature is usable on a 360 px screen; screenshots saved as evidence |
| **Thu 24** | Friend deploys the backend from `docs/DEPLOY.md` (Docker + Caddy + DuckDNS); website deployed to Vercel with `VITE_API_URL` / `VITE_WS_URL`. Run the 50-client load test against the live `wss://` URL and save the numbers | `webapp-testing` | A public HTTPS link works and the load test shows every ball under 1 s |
| **Fri 25** | AI live run with the real key (`npm run ai-eval`), tune prompts, set the commentary budget from the real limits. Redis pub/sub, two instances (G1). CI workflow | — | AI answers come from the model and stay grounded; a fan on each instance sees every ball |
| **Sat 26** | `docs/DESIGN_DECISIONS.md` (the three walkthrough questions), README API table, evidence folder. Bonuses: PWA offline scorecard, then voice Ask | `architecture-decision-records`, `asd-ste100` | Docs read cleanly; bonuses work on the live link |
| **Sun 27** | Wicket push notifications if time. Morning: 20-minute mock walkthrough. Afternoon: fix what it exposes, final checks. **Submit by 8 PM** | — | You can answer the three big questions without notes |

Two dependencies sit outside my control and both are now on the critical path:

1. **The VM**, set up by your friend from `docs/DEPLOY.md` by **Wed 23** so Thursday's load test is not rushed. Needs: Docker, ports 80/443 open, a DuckDNS name pointing at it.
2. **AI key**: done on 22 Dec (Groq, `qwen/qwen3.8-27b`). Nothing outstanding.

## Decisions already made

Recorded here so the walkthrough can defend them. Full reasoning for the three graded questions
goes in `docs/DESIGN_DECISIONS.md` on Sat 26.

| Decision | Instead of | Why |
| --- | --- | --- |
| Node 22 + Express, one process for API + hub + simulator | Separate services | Fewer moving parts to deploy and explain this week; the split is a clear later step |
| Plain `ws` | Socket.IO | The judges' test speaks raw WebSocket; Socket.IO adds its own protocol on top |
| Postgres as the single source of truth, `seq` as the shared counter | In-memory state | Replay correctness never depends on the network or Redis, only on the database |
| Score snapshot stored on every ball | Summing balls on read | The scoreboard is one row read, and a replayed ball shows the exact score fans saw live |
| Scoring an over inside the ball's own transaction | A separate job | A crash can never leave an over half-scored |
| Prediction locking via the match row lock a ball already takes | A separate lock or check | One lock orders balls and predictions against each other, so nothing can slip in |
| We compute the facts, the AI only phrases them, and every number is checked afterwards | Trusting the model | This is the answer to "how do you stop the AI inventing stats" |
| Every AI feature has a non-AI fallback | Failing when the AI is down | A ball always gets a line; chat still blocks abuse; the match never stalls |
| Replay bounded at 2,000 balls with a `resync` message | Replaying all history | The demo never ends, so `since=0` would otherwise be tens of thousands of rows per fan |
| React + Vite on Vercel, backend + Postgres on a VM behind Caddy (HTTPS/WSS) | Serving the built client from Express | Free hosting for both. Costs us a cross-origin setup: a CORS allowlist, configurable API/WS URLs, and TLS on the VM, because browsers block `http://`/`ws://` from an HTTPS page. Risk: the VM must stay up through marking |
| One staged CI/CD pipeline publishing images and the Helm chart to GHCR; Compose, Helm and kustomize all supported | Only the VM Compose file | The same images run anywhere, and every change is checked, tested, scanned and traceable to a commit. Costs: more files to keep in step. Proven on GitHub on 23 Dec: every stage passed (including installing the chart into a real cluster), and the images and Helm chart are public on ghcr.io |
| The website image reads its backend URLs when the container starts | Baking them into the build | One image works for every environment (needed for Kubernetes). Vercel still uses the build-time `VITE_*` values |
| Overs numbered from 0 in the database | 1-based | Matches cricket notation (ball 12.3 is in over 12); texts shown to people use 1-based |
| `bcryptjs` | native `bcrypt` | Installs anywhere without a compiler, which matters on Windows and unknown hosts |

Settled earlier: GitHub repo in Chitrita's account (private now, public at submission); match length
10 overs a side; the demo match loops forever with no pause between innings.

## Risks and glossary

### Risks

| Risk | What we do about it |
| --- | --- |
| The AI runs on Groq's free tier: about 100 requests a day per model, and it answers 429 to bursts. | Daily caps by priority (Ask, then moderation, then summaries, then commentary), commentary only on wickets and boundaries, low per-minute guards, and a fallback for every feature. Verified against the real model on 22 Dec: `docs/evidence/ai-eval.md`. |
| The backend runs on a friend's VM, and the 20-mark realtime test needs it publicly reachable over HTTPS/WSS. If the VM is down while judges test, those marks are lost. | The stack is packaged and proven locally (`docs/DEPLOY.md`: Docker, Caddy, Postgres, 60 wss fans, 27 ms spread). Ask the friend to confirm the VM stays up through the end of December, and check the live URL on the 26th and 27th. |
| The host sleeps or restarts, so the demo match stops. | Every container restarts by itself (`restart: unless-stopped`) and the simulator resumes from `sim_state`. |
| The judges' 50-client test runs from far away and network lag eats the 1-second budget. | Each ball is serialised once and sent immediately, with no batching. Measure from another region in Thursday's load test. |
| Scope creep from bonuses. | Bonuses start only after the website, deployment and docs are done. |
| You can't explain a part in the walkthrough. | Daily reviews, `WALKTHROUGH.md`, practice questions, Sunday mock. |

### Glossary

- **API:** the set of web addresses the phone calls to do things (log in, predict).
- **WebSocket:** a connection that stays open so the server can push data the instant it happens.
- **seq:** the ball’s sequence number, 1, 2, 3, ..., never repeated, never reused.
- **Fan-out:** sending one message to many connected fans.
- **Pub/sub:** publish/subscribe. One part announces “new ball” on a channel; everyone listening on that channel hears it.
- **Transaction:** a group of database changes that happen all together or not at all.
- **JWT:** a signed token proving who you are, sent with each request.
- **Grounding:** making the AI answer only from data we give it.
- **PWA:** a website that can be installed like an app and work offline.
