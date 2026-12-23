# Krikbuzz Live — project context for Claude

Accio hackathon Round 2 (Full Stack Developer track). Build, deploy and submit **Krikbuzz Live**,
a real-time cricket match centre with AI. Full brief: `docs/BRIEF.md`. Full plan: `docs/PLAN.md`.

## Deadline
- Submission closes **midnight at the end of Sunday 27 December 2026**. Target: submit by **Sun 27 Dec, 8 PM**.
- A ~20-minute AI walkthrough happens at submission. It will ask: how a reconnecting fan gets
  missed balls, how we stop the AI inventing stats, and what breaks first at 100,000 fans.

## How we work (important)
- **Claude writes the code; Chitrita reviews and learns.** Chitrita is new to projects of this size.
  Explain every choice in plain language as you go, and keep explanations short and concrete.
- **Ask before** pushing to GitHub, opening PRs, creating any account or cloud resource, or deploying.
- Build one feature at a time, with small, well-described commits (commit history is graded).
- End of each day: a short review of what was built, add that day's section to `WALKTHROUGH.md`,
  and give Chitrita **5 practice questions** on it. Sunday morning: a 20-minute mock walkthrough.
- Never put secrets (Groq key, DB URLs, JWT secret) in the repo. Use `.env` (git-ignored) and the host's settings.

## Decisions made
- **Stack:** Node.js 22 + Express (API), `ws` (plain WebSockets, NOT Socket.IO: the judges' test speaks raw
  WebSocket), Postgres (source of truth), Redis pub/sub (for 2 instances), React + Vite website on **Vercel**.
  Tests: Node's built-in `node --test` + supertest. CI: GitHub Actions with Postgres + Redis.
- **Hosting (decided 22 Dec):** website on Vercel; backend + Postgres on a friend's VM in Docker, behind Caddy for
  HTTPS/WSS (a Vercel page cannot call `http://` or `ws://`). Cross-origin, so CORS is an allowlist (`CORS_ORIGINS`,
  wildcard for previews) and the client reads `VITE_API_URL` / `VITE_WS_URL`. `TRUST_PROXY=1`. See `docs/DEPLOY.md`.
- **Packaging and delivery (decided 23 Dec):** two images (`krikbuzz-server`, `krikbuzz-web`) published to GHCR by one staged
  GitHub Actions pipeline (checks, tests, build+smoke+scan, publish, optional deploy). Run it as Docker Compose on one
  machine (`deploy/docker-compose.yml`, own project name `krikbuzz-stack`), or on Kubernetes (Helm chart `deploy/helm/krikbuzz`,
  plain manifests `deploy/k8s`). The website image reads its backend URLs at start-up (`API_URL`, `WS_URL` -> `/config.js`).
  **Exactly one server process may run the simulator** (Recreate strategy, replicas 1; the chart refuses more) until Redis exists.
  Guides: `docs/CICD.md`, `docs/DEPLOY.md`, `deploy/KUBERNETES.md`.
- **AI:** any OpenAI-compatible provider (Groq preferred; Gemini works too, only base URL, key and model names change). Small fast model for commentary and moderation, larger model
  for Ask and innings summaries. Groq's free tier is tight, so commentary needs a per-minute budget, only calls the
  AI while fans are watching, and falls back to a template line. Check the real limits on Chitrita's key.
- **Client:** mobile-first website; PWA comes later as a bonus.
- **One server process** runs API + WebSocket hub + simulator. With 2 instances, only one runs the simulator
  (Postgres advisory lock); Redis carries every ball to both.
- **Ball rate:** one ball every 2.5 s (brief requires at least one every 3 s), no pause between innings, loops forever.
- **Overs are 0-based** (ball 12.3 is in over 12); predictions use the same numbering.
- **Bonus order:** PWA with offline scorecard → voice Ask → wicket push notifications.
- **Nice touches if time allows:** momentum bar, "while you were away" catch-up card, ball animations
  (4, 6, wicket), prediction streaks.

## Must-have evidence (save outputs in `docs/evidence/`)
- Realtime: 50-client load test on the live link, every ball within 1 s; reconnect replay test.
- Scorecard correctness test (recompute a whole match from scratch, compare to stored snapshots).
- Ask guardrail suite (tricky questions → refusals or only numbers from our data).
- `docs/DESIGN_DECISIONS.md` answering the three walkthrough questions.

## Still open
- Hosting: Railway (recommended, ~$5/month, always on), Render paid, or Fly.io. Needed by **Tue 22 Dec**.
- OK to create the GitHub repo in Chitrita's account (private now, public at submission)?
- Match length: 10 overs a side proposed.

## Required API contract (judges' tests use it exactly)
- `GET /api/health` → `{ "status": "ok" }`
- `POST /api/auth/signup {email,password,name}`, `POST /api/auth/login {email,password}` → `{ "token", "user" }`; Bearer auth
- `GET /api/matches`; `GET /api/matches/:id/balls?since=<seq>` → `{ "balls": [...] }` (every ball after seq)
- WebSocket `/ws?matchId=<id>&since=<seq>`; every ball is a JSON message with `"type": "ball"` and increasing integer `"seq"`
- `POST /api/matches/:id/predictions {innings, over, bucket}` with bucket `0-5`, `6-10` or `11+`
- `GET /api/matches/:id/leaderboard`; `POST /api/matches/:id/chat {text}`; `POST /api/matches/:id/ask {question}` → `{ "answer" }`
- `POST /api/matches/:id/simulate` is admin only
- Always-live demo match id: `demo`
