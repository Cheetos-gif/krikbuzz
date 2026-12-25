# Deploying the backend on a VM

The website runs on **Vercel**. The backend (API, WebSocket hub, match simulator) and its database run
on **one VM** with Docker. This page is for whoever owns the VM.

```
 fan's phone ──https──▶ Vercel (website)
      │
      └──https / wss──▶ your-name.duckdns.org ──▶ Caddy :443 ──▶ app :3000 ──▶ Postgres
                                                  (TLS, certificate)
```

**Why HTTPS is not optional.** The Vercel page is served over HTTPS. A browser refuses to let an HTTPS page
call `http://` or `ws://` (this is called mixed content), so a plain-HTTP backend would make the site load
and then fail every request without a clear error. The backend must be reachable as `https://` and `wss://`.
Caddy does this and renews the certificate by itself.

## What you need

| Need | Detail |
| --- | --- |
| A Linux VM that stays on | Until at least the end of December, because marking may happen after the 27th. 1 GB RAM is enough. |
| Docker + the Compose plugin | `docker compose version` must work. |
| A public IP address | The VM must be reachable from the internet. |
| Ports **80** and **443** open | In the VM's firewall **and** in the cloud provider's security group. Caddy needs 80 to get the certificate and 443 to serve. |
| A hostname that points at the VM | See step 1. |

## 1. Get a hostname (free)

Caddy can only get a certificate for a name, not a bare IP address.

1. Go to https://www.duckdns.org and sign in with GitHub.
2. Create a subdomain, for example `krikbuzz`, and set its **current ip** to the VM's public IP.
3. Your hostname is now `krikbuzz.duckdns.org`.

Check it from any computer: `nslookup krikbuzz.duckdns.org` must print the VM's IP.

(If the VM already has a domain name, use that instead. If ports 80 and 443 cannot be opened at all, use a
Cloudflare Tunnel instead of Caddy. That needs a Cloudflare account and a domain on it.)

## 2. Get the code and fill in the settings

```sh
git clone https://github.com/Cheetos-gif/krikbuzz.git
cd krikbuzz/deploy
cp .env.example .env
nano .env
```

Fill in at least:

- `DOMAIN` — the hostname from step 1.
- `POSTGRES_PASSWORD` — any long random string.
- `JWT_SECRET` — run `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`
  (or `openssl rand -base64 32`). The server refuses to start in production with a short or guessable secret.
- `ADMIN_EMAILS` — the email that should become the admin.
- `CORS_ORIGINS` — the Vercel address of the website. The default admits `krikbuzz.vercel.app` and every
  `*.vercel.app` preview. Tighten it to the real address once it exists.
- `LLM_API_KEY` — the Groq key, if you have it. Without it the app still runs on built-in fallbacks.

`.env` holds secrets. It is git-ignored. Never commit it.

## 3. Start it

The CI/CD pipeline publishes ready-made images to GitHub Container Registry (see `CICD.md`), so the VM does
not need to build anything:

```sh
docker compose pull        # download the images named by KRIKBUZZ_TAG in .env
docker compose up -d
docker compose ps          # postgres, app and caddy should all say "running" / "healthy"
docker compose logs -f app # Ctrl-C to stop watching
```

- The images are public once the repository is public. While it is private, log in first with a GitHub
  personal access token that has the `read:packages` permission:
  `echo TOKEN | docker login ghcr.io -u YOUR-GITHUB-NAME --password-stdin`.
- **Before the first release exists there is nothing to pull.** Build on the VM instead:
  `docker compose up -d --build`.
- `KRIKBUZZ_TAG` in `.env` chooses the version: `latest` (newest main), `sha-1a2b3c4` (one exact commit, best for
  repeatable deploys) or `v1.0.0` (a release).
- The server image **already serves the website** on the same hostname (see "One link" below), so nothing extra is
  needed for that. The older `CADDYFILE=Caddyfile.fullstack` with `docker compose --profile web up -d` still works
  if you prefer the website to come from its own nginx container.
- **The image is now built from the repository root** (`docker build -f server/Dockerfile .`) because it carries
  the website too. `docker compose up -d --build` does this for you.

The first start takes a few minutes while images download and the database is created.

## 4. Check it works

From any computer, not the VM:

```sh
curl https://YOUR-HOSTNAME/api/health          # {"status":"ok"}
curl https://YOUR-HOSTNAME/api/health/details  # {"status":"ok","ai":"enabled","simulator":true}
curl "https://YOUR-HOSTNAME/api/matches/demo/balls?since=0&limit=3"
```

For the WebSocket (needs Node):

```sh
npx wscat -c "wss://YOUR-HOSTNAME/ws?matchId=demo"
```

A new ball should arrive about every 2.5 seconds. If `ai` says `fallback`, the `LLM_API_KEY` did not arrive.

## One link for the website, the API and the live socket

The **server image also contains the website**. Once the new image is running, the backend hostname serves all three:

| Address | What answers |
| --- | --- |
| `https://YOUR-HOSTNAME/` | the website (any page address, such as `/predict`, opens it too) |
| `https://YOUR-HOSTNAME/api/...` | the API (an unknown `/api` path is a JSON 404, never the website) |
| `wss://YOUR-HOSTNAME/ws?matchId=demo&since=0` | the live socket |

So **submit `https://YOUR-HOSTNAME` as the one link**: a test that uses it as its only base URL finds the API and the
socket. The Vercel site keeps working as before and talks to the same backend. It cannot be the single link, because
Vercel does not forward WebSockets.

Nothing to configure: the image sets `WEB_DIR=/app/public`. To run an API-only server, unset `WEB_DIR`. Nothing
in the stack uses `GET /` as a health check (Docker, Kubernetes and the chart all use `/api/health`), so serving
the website there changes no probe. After updating, check it with:

```sh
curl -s https://YOUR-HOSTNAME/ | grep -o "<div id=\"root\">"   # the website
curl -s https://YOUR-HOSTNAME/api/nope                              # {"error":"not found"}
```

## 5. Tell the website where the backend is

In the Vercel project settings, add these environment variables and redeploy:

| Variable | Value |
| --- | --- |
| `VITE_API_URL` | `https://YOUR-HOSTNAME` |
| `VITE_WS_URL` | `wss://YOUR-HOSTNAME/ws` |

## Day-to-day

| Task | Command (from `deploy/`) |
| --- | --- |
| See what is running | `docker compose ps` |
| Watch the app log | `docker compose logs -f app` |
| Update to a new version | set `KRIKBUZZ_TAG` in `.env`, then `docker compose pull && docker compose up -d` |
| Update when building on the VM | `git pull && docker compose up -d --build` |
| Restart | `docker compose restart app` |
| Stop everything (data is kept) | `docker compose down` |
| Wipe the database too | `docker compose down -v` (destroys all data) |

Everything restarts by itself after a VM reboot (`restart: unless-stopped`). The demo match picks up where
it stopped, because its state lives in the database.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| The site loads but nothing updates | The backend is `http://` or `ws://`, or `VITE_WS_URL` does not start with `wss://`. |
| Browser console: "blocked by CORS policy" | The website's address is not in `CORS_ORIGINS`. Add it, then `docker compose up -d`. |
| `curl` to the hostname times out | Ports 80/443 are closed in the firewall or cloud security group, or DuckDNS points at the wrong IP. |
| Caddy log says it cannot get a certificate | Same as above, or the hostname does not resolve yet. `docker compose logs caddy` |
| `app` keeps restarting | `docker compose logs app`. Usually `JWT_SECRET` is too short or `POSTGRES_PASSWORD` is empty. |
| Signups return 429 | `TRUST_PROXY` is wrong. The compose file sets it to `1`; do not change it. |

## Other ways to run it

- **Kubernetes** (Helm chart or plain manifests): see `KUBERNETES.md` in the `deploy/` folder.
- **Automatic deploys** from GitHub whenever `main` changes: see `CICD.md` in this folder.

## Running two backend copies later

Not supported yet. The match simulator must run in exactly one process. A second copy needs Redis and
`RUN_SIMULATOR=0` (planned for Friday).
