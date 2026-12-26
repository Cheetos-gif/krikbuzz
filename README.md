# Krikbuzz Live

A live cricket match centre for the phone, with AI. Every ball of an always-on demo match reaches every fan in well under a
second. A fan who loses signal gets back every ball they missed, in order. Fans can predict the runs in the next over, chat with
each other, and ask the match a question and get an answer that comes only from the match's own data.

**Live:** https://api-krikbuzz.upayan.dev (the website, `/api` and `/ws` on one address; the always-live demo match has the id `demo`).

Built for the Accio hackathon, Round 2, Full Stack Developer track. The brief is in [docs/BRIEF.md](docs/BRIEF.md).

**Contents:** [What it does](#what-it-does) · [The screens](#the-screens) · [Three hard questions](#the-three-hard-questions) · [How it is built](#how-it-is-built) · [Run it locally](#run-it-locally) · [Configuration](#configuration) · [The API](#the-api) · [Tests](#tests) · [Deploying](#deploying) · [What is not built](#what-is-not-built) · [More documents](#more-documents)

## What it does

| Feature | What a fan sees | Where it lives |
| --- | --- | --- |
| **Live scoreboard** | Runs, wickets, overs (legal balls only), run rate, target and the chase line, correct to the ball. Live batters and bowler, and a full scorecard. | `server/src/scorecard.js`, `web/src/lib/crease.js` |
| **Ball by ball** | Every delivery on a red line, with a "chapter" for each finished over. Reading is never interrupted: while a fan scrolls the feed, new balls wait behind a "3 new balls" pill. | `web/src/components/BallFeed.jsx` |
| **Realtime, with replay** | Each ball has a number (`seq`) that only goes up. A reconnecting phone sends the last `seq` it showed and gets every missed ball once, in order, before live balls. | `server/src/hub.js`, `web/src/lib/liveStore.js` |
| **Predictions and leaderboard** | Pick the runs bucket (`0-5`, `6-10`, `11+`) for an over that has not started. 10 points for the right bucket, 3 for the one next to it. One pick per over, locked when the over's first ball is bowled. | `server/src/predictions.js` |
| **Fan chat** | Realtime, 5 messages per 10 seconds per fan, and moderation (a word list, then an AI check) that blocks abuse with HTTP 422. | `server/src/routes/chat.js`, `server/src/services/moderation.js` |
| **AI commentary** | One line for every ball. A plain built-in line appears at once; an AI line, when there is one, replaces it a moment later. A line is kept only if it passes a check against that one ball. | `server/src/services/commentary.js` |
| **Ask the match** | Questions such as "who is the top scorer?" are answered from the stored data. Common questions are answered by code; the rest go to the AI, and its answer is thrown away unless every number in it is in our data. Anything else is refused. | `server/src/services/ask.js` |
| **Innings summary** | When an innings ends: a short summary with exactly three highlights. | `server/src/services/summary.js` |
| **Voice** | Speak a question, and have answers read aloud (needs a browser that supports it). | `web/src/lib/speech.js` |
| **Offline** | The app opens with no network and shows the last saved scorecard, with a note of how old it is. | `web/public/sw.js` |
| **Accounts and roles** | Sign up and sign in. Two roles, `fan` and `admin`. The admin can bowl extra balls with `POST /api/matches/demo/simulate`. | `server/src/auth.js` |

The demo match is bowled by a simulator in the server, one ball every 2.5 seconds, between "Mumbai Mavericks" and "Chennai
Chargers", 10 overs a side. When the second innings ends, the match starts again, forever.

## The screens

A phone-first website, with a laptop layout from 1000 px wide. The design is in [docs/redesign/DESIGN.md](docs/redesign/DESIGN.md).

- **Home** (first visit only): "Never miss a ball", the live score, and the three promises: 2.5 seconds between balls, 10 points for a right call, 0 made-up numbers.
- **Match:** score card, this over, the two batters and the bowler, quick prediction, AI summary, and the ball-by-ball feed. A SIX or a wicket briefly takes over the score card.
- **Predict:** pick an over and a range, then see your picks and the leaderboard.
- **Chat:** one list of messages and a box that is always in reach.
- **Ask:** a question box, suggestions, and answers. The number in the answer is drawn large.
- **Sign in / Create account:** full-screen, with a mascot.

## The three hard questions

The walkthrough asks these. The full answers, with proof, are in [docs/DESIGN_DECISIONS.md](docs/DESIGN_DECISIONS.md).

1. **How does a reconnecting fan get the balls they missed?** The phone remembers the `seq` of the newest ball it showed and reconnects with `since=<seq>`. The server joins the fan to the broadcast list first, reads the missed balls from Postgres, then sends the balls that queued up meanwhile, skipping any already sent, and switches the fan to live in one step with no `await` in it. Postgres is the source of truth, so a lost network message is recovered from the database.
2. **How do you stop the AI inventing stats?** Our code computes the facts and the AI only phrases them. Code refuses what the data cannot answer and answers the common questions itself. For the rest, every number and every name in the AI's reply is checked against the fact sheet, and a failed check means the fan gets a fixed refusal instead.
3. **What breaks first at 100,000 fans?** The single server process that sends every ball to every socket. We measured up to 3,000 fans on one laptop; beyond that it is reasoning, and the document says which parts. The fix (several server copies joined by Redis) is designed for but not built.

## How it is built

```mermaid
flowchart LR
  Phone["Phone or laptop<br/>React website"] -- "HTTPS /api" --> Server
  Phone -- "WebSocket /ws" --> Server
  subgraph Server["One Node.js process"]
    API["Express API"]
    Hub["WebSocket hub"]
    Sim["Ball simulator"]
    AI["AI services"]
  end
  Server --> DB[("Postgres<br/>source of truth")]
  AI -. "OpenAI-compatible API" .-> LLM["Groq or any LLM"]
```

- **Server:** Node.js 22 and Express, plain `ws` WebSockets (not Socket.IO, so any WebSocket client can connect), and `pg`. One process runs the API, the hub, the simulator and the AI services.
- **Database:** Postgres holds users, balls, predictions, chat and summaries. A ball and the simulator's state are saved in one transaction, then announced to the hub.
- **Website:** React and Vite, plain CSS, no UI library. State is kept in a few small stores outside React, read with `useSyncExternalStore`.
- **AI:** any OpenAI-compatible provider (Groq by default). Every AI feature has a non-AI fallback, so the app works with no key at all.
- **Delivery:** two Docker images (the server image also carries the built website), a Helm chart, and one GitHub Actions pipeline.

The detailed description, with diagrams, is in [ARCHITECTURE.md](ARCHITECTURE.md).

## Run it locally

You need Node 22 and a Postgres 16 or newer on port 5433 with two databases, `krikbuzz` and `krikbuzz_test`. Docker is the easy way:

```sh
cp .env.example .env                  # then set JWT_SECRET (the file says how)
docker compose up -d                  # Postgres on host port 5433 (and a Redis the code does not use yet)
docker compose exec postgres psql -U krikbuzz -c "CREATE DATABASE krikbuzz_test"   # once, for the tests

cd server && npm install && npm start      # API, WebSocket and simulator on http://localhost:3000
cd web && npm install && npm run dev       # the website on http://localhost:5173
```

Open http://localhost:5173. The dev website talks to the API at `http://localhost:3000`.

You do not need an AI key. Without `LLM_API_KEY`, commentary uses its built-in lines, Ask answers common questions from the data and says it is unavailable for the rest, and chat uses the word list only. To see the AI features, set `LLM_API_KEY` (and `LLM_BASE_URL` if you do not use Groq).

To serve the website from the server on one address, as production does, build it and point `WEB_DIR` at it:

```sh
cd web && npm run build
cd ../server && WEB_DIR=../web/dist npm start      # now http://localhost:3000 is the website, /api and /ws
```

## Configuration

Every setting is read in [`server/src/config.js`](server/src/config.js) with a safe default. The ones you are most likely to touch (the full list, with comments, is in [`.env.example`](.env.example)):

| Variable | What it does |
| --- | --- |
| `DATABASE_URL` | Postgres connection string. |
| `JWT_SECRET` | Signs login tokens. Required. In production the server refuses a short or sample value. |
| `ADMIN_EMAILS` | Comma-separated emails that become admins when they sign up. The only way to make an admin. |
| `PORT`, `MATCH_OVERS`, `BALL_INTERVAL_MS` | Server port (3000), overs per side (10) and milliseconds between balls (2500). |
| `RUN_SIMULATOR` | `0` turns the simulator off. Exactly one process may bowl the match. |
| `WEB_DIR` | Folder with the built website. Set, the server also serves the page. |
| `CORS_ORIGINS` | Browser origins allowed to call the API from another address. |
| `TRUST_PROXY`, `CLIENT_IP_HEADER` | How to find the real client address behind a proxy, for rate limits. |
| `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL_*` | The AI provider, and the models for Ask, moderation, summaries and commentary. |
| `COMMENTARY_MODE` | `over` (default, one AI call per finished over) or `ball` (one per ball, for a paid plan). |
| `*_LLM_PER_DAY`, `*_LLM_PER_MIN` | Budgets that keep each AI feature inside the provider's free tier. |

## The API

All JSON. Send `Authorization: Bearer <token>` where a login is needed. The demo match id is `demo`.

| Endpoint | What it does |
| --- | --- |
| `GET /api/health` | `{"status":"ok"}`, exactly. More detail at `/api/health/details`. |
| `POST /api/auth/signup` `{email,password,name}` | Creates a fan and returns `{token,user}`. The password needs 6 to 72 characters. |
| `POST /api/auth/login` `{email,password}` | Returns `{token,user}`. Any password length is accepted, so older accounts still work. |
| `GET /api/matches`, `GET /api/matches/:id` | The match list, and one match with its scoreboard. |
| `GET /api/matches/:id/balls?since=<seq>&limit=<n>` | Balls after `seq`, oldest first, up to 2,000 per request. `more` and `nextSince` say how to page on. |
| `WS /ws?matchId=<id>&since=<seq>` | Live balls. Sends every ball after `since` first, in order, then goes live. Messages have a `type`: `ball`, `commentary`, `chat`, `leaderboard`, `summary` or `resync`. |
| `POST /api/matches/:id/predictions` `{innings,over,bucket}` | One pick per over (`0-5`, `6-10`, `11+`). `409` if the over has started or you already picked. |
| `GET /api/matches/:id/predictions/me`, `GET /api/matches/:id/leaderboard` | Your picks for the current innings, and the standings. |
| `GET /api/matches/:id/chat`, `POST /api/matches/:id/chat` `{text}` | Recent messages, and send one (up to 280 characters). `429` when too fast, `422` when blocked. |
| `POST /api/matches/:id/ask` `{question}` | `{answer, source}`. `source` is `direct`, `ai`, `refusal` or `fallback`. |
| `GET /api/matches/:id/summaries` | Innings summaries. |
| `POST /api/matches/:id/simulate` `{balls}` | Admin only. Bowls 1 to 50 extra balls. A fan gets `403`. |

`GET /balls` returns at most 2,000 balls a request, because the demo match never ends and has tens of thousands of balls. When there are more, the response says `"more": true` and gives `nextSince`; ask again with `since=<nextSince>` until `more` is `false`.

```json
{ "balls": [ { "type": "ball", "seq": 2001, "...": "..." } ], "nextSince": 4000, "more": true }
```

## Tests

```sh
cd server && npm test      # 330 server tests (needs Postgres, see above)
cd web && npm test         # 252 website tests
```

- The server tests use a fake AI that can misbehave in eight different ways, so no test ever calls a real AI.
- `server/test/ws.test.js` covers replay, the gap between connecting and joining, the queue, and the limits of the hub. `server/test/ask.test.js` puts 32 tricky questions to eight misbehaving fake AIs.
- The website tests cover the live store (duplicates, gaps, backoff, offline), the feed, the screens, the router, sign in and the home page.
- Measured results are in [docs/evidence/](docs/evidence/): the load tests (50, 1,000 and 3,000 fans, and 50 fans on the live address) and a run of the real model against the 32 Ask questions.

## Deploying

One pipeline, [`.github/workflows/ci-cd.yml`](.github/workflows/ci-cd.yml), runs on every push to `main`: static checks and a secret scan, the server and website tests, a build of both images with smoke tests and a vulnerability scan, an install of the Helm chart into a throwaway Kubernetes cluster, and then it publishes to `ghcr.io/cheetos-gif/`:

- `krikbuzz-server`: the API, the WebSocket hub, the simulator and the built website, on one address.
- `krikbuzz-web`: the website alone, served by nginx.
- the Helm chart `deploy/helm/krikbuzz`, as an OCI chart.

Images are tagged `sha-<commit>`, `main` and `latest`. The chart can be installed on a Kubernetes cluster (`deploy/helm/krikbuzz`, plain manifests in `deploy/k8s`), and `deploy/docker-compose.yml` runs the stack on one machine behind Caddy. The server runs as **one replica with a `Recreate` strategy**, and the chart refuses more than one, because the simulator lives inside the server process. See [docs/DEPLOY.md](docs/DEPLOY.md), [deploy/KUBERNETES.md](deploy/KUBERNETES.md) and [docs/CICD.md](docs/CICD.md).

## What is not built

- **Redis and more than one server copy.** The hub is designed for it (`server/src/bus.js` is the one place balls are announced) but it is not built. Rate limits and the Ask cache live in one process.
- **Push notifications for wickets.**
- **Tests above 3,000 fans**, and any test of the live address with more than 50 fans.
- The number check on AI answers proves a number exists in our data, not that it belongs to the right player. This is why code answers most questions.
- Chat moderation fails open: if the AI is down, the word list is the only filter.
- Login tokens last 24 hours and cannot be revoked.

The full list of limits is at the end of [docs/DESIGN_DECISIONS.md](docs/DESIGN_DECISIONS.md).

## More documents

| Document | What it is |
| --- | --- |
| [ARCHITECTURE.md](ARCHITECTURE.md) | How the system works, in detail, with diagrams |
| [docs/DESIGN_DECISIONS.md](docs/DESIGN_DECISIONS.md) | The three walkthrough answers, the other decisions, and the limits |
| [docs/BRIEF.md](docs/BRIEF.md) | The problem statement |
| [docs/PLAN.md](docs/PLAN.md) | The build plan |
| [docs/DEPLOY.md](docs/DEPLOY.md), [docs/CICD.md](docs/CICD.md), [deploy/KUBERNETES.md](deploy/KUBERNETES.md) | Deployment and the pipeline |
| [docs/redesign/DESIGN.md](docs/redesign/DESIGN.md) | The website's visual design and behaviour |
| [docs/FRONTEND_AUDIT.md](docs/FRONTEND_AUDIT.md) | A map of the website and what must not break |
| [docs/evidence/](docs/evidence/) | Load-test and AI-evaluation results |
| [WALKTHROUGH.md](WALKTHROUGH.md) | Day-by-day build notes in plain language, with practice questions |
