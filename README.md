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

## Packaging and delivery

- Docker images: `server/Dockerfile` (build from the repo root: `docker build -f server/Dockerfile .`) and `web/Dockerfile`. Published to `ghcr.io/cheetos-gif/krikbuzz-server` and `krikbuzz-web`.
- **One link:** the server image also contains the built website, so the backend address serves the page, `/api` and `/ws` (see [docs/DEPLOY.md](docs/DEPLOY.md)).
- One machine: `deploy/docker-compose.yml` (Postgres, app, Caddy for HTTPS; optional website). See [docs/DEPLOY.md](docs/DEPLOY.md).
- Kubernetes: Helm chart in `deploy/helm/krikbuzz` and plain manifests in `deploy/k8s`. See [deploy/KUBERNETES.md](deploy/KUBERNETES.md).
- CI/CD: [.github/workflows/ci-cd.yml](.github/workflows/ci-cd.yml), explained in [docs/CICD.md](docs/CICD.md).
