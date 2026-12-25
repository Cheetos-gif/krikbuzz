# Krikbuzz Live

Real-time cricket match centre with AI: live scoreboard, ball-by-ball feed, predictions, chat and "Ask the match".
Brief: [docs/BRIEF.md](docs/BRIEF.md). Plan: [docs/PLAN.md](docs/PLAN.md). Design decisions (reconnect, AI guardrails, scaling): [docs/DESIGN_DECISIONS.md](docs/DESIGN_DECISIONS.md). Learning notes: [WALKTHROUGH.md](WALKTHROUGH.md).

## Run locally

Requires Node 22 and Docker.

```sh
cp .env.example .env          # then edit if needed
docker compose up -d          # Postgres (host port 5433) and Redis
docker compose exec postgres psql -U krikbuzz -c "CREATE DATABASE krikbuzz_test"   # once, for tests
cd server && npm install
npm start                     # API on :3000, simulator bowls the `demo` match
npm test                      # unit + API tests (uses TEST_DATABASE_URL)
```

## Layout

- `server/src/sim/` ball simulator (pure engine + database runner)
- `server/src/routes/` HTTP API
- `server/src/db/schema.sql` Postgres tables
- `web/` React site (Vite). `cd web && npm install && npm run dev`; tests with `npm test`. Deployed on Vercel; see `web/.env.example` for the backend URLs
- `deploy/` and `docs/DEPLOY.md` the backend on a VM: Docker, Postgres and Caddy (HTTPS/WSS)

## API

All JSON. Send `Authorization: Bearer <token>` where a login is needed. The demo match id is `demo`.

| Endpoint | What it does |
| --- | --- |
| `GET /api/health` | `{"status":"ok"}` (more detail at `/api/health/details`) |
| `POST /api/auth/signup` `{email,password,name}` | Creates a fan. The password needs **8 to 72 characters** (new sign-ups only) |
| `POST /api/auth/login` `{email,password}` | `{token,user}`. Any password length is accepted here, so older accounts still work |
| `GET /api/matches`, `GET /api/matches/:id` | The match list, and one match with its scoreboard |
| `GET /api/matches/:id/balls?since=<seq>&limit=<n>` | Balls after `seq`, oldest first (see below) |
| `WS /ws?matchId=<id>&since=<seq>` | Live balls. Sends every ball after `since` first, in order, then goes live |
| `POST /api/matches/:id/predictions` `{innings,over,bucket}` | One prediction per over (`0-5`, `6-10` or `11+`), any over of the current innings that has not started |
| `GET /api/matches/:id/leaderboard`, `POST /api/matches/:id/chat` `{text}`, `POST /api/matches/:id/ask` `{question}` | Standings, fan chat, "Ask the match" |

**`GET /balls` returns at most 2,000 balls per request** (about 80 minutes of play). The contract says "every ball after
`seq`", but the demo match never ends and has tens of thousands of balls, so one request cannot return all of them.
When there are more, the response says so: `more` is `true` and `nextSince` is the `seq` of the last ball sent. Ask
again with `since=<nextSince>` until `more` is `false`:

```json
{ "balls": [ { "seq": 2001, "..." : "..." } ], "nextSince": 4000, "more": true }
```

A client that is less than 2,000 balls behind gets everything in one request. `limit` can be lower (1 to 2,000); a
higher value is held to 2,000. The WebSocket replay is separate: it sends missed balls in pages of 500 over the socket,
and tells a fan who is more than 2,000 balls behind to reload the scoreboard instead (`resync`).

## Packaging and delivery

- Docker images: `server/Dockerfile` (build from the repo root: `docker build -f server/Dockerfile .`) and `web/Dockerfile`. Published to `ghcr.io/cheetos-gif/krikbuzz-server` and `krikbuzz-web`.
- **One link:** the server image also contains the built website, so the backend address serves the page, `/api` and `/ws` (see [docs/DEPLOY.md](docs/DEPLOY.md)).
- One machine: `deploy/docker-compose.yml` (Postgres, app, Caddy for HTTPS; optional website). See [docs/DEPLOY.md](docs/DEPLOY.md).
- Kubernetes: Helm chart in `deploy/helm/krikbuzz` and plain manifests in `deploy/k8s`. See [deploy/KUBERNETES.md](deploy/KUBERNETES.md).
- CI/CD: [.github/workflows/ci-cd.yml](.github/workflows/ci-cd.yml), explained in [docs/CICD.md](docs/CICD.md).
