# Running Krikbuzz on Kubernetes

This is the Kubernetes alternative to the single-VM setup in [`docs/DEPLOY.md`](../docs/DEPLOY.md). You get
the same app (API, WebSocket hub, match simulator, optional website) plus a database, packaged two ways:

| Way | Where | Pick it when |
| --- | --- | --- |
| **Helm chart** | [`deploy/helm/krikbuzz`](helm/krikbuzz) | You want one command to install, upgrade and roll back, and settings in one values file. |
| **Plain manifests (kustomize)** | [`deploy/k8s`](k8s) | You do not use Helm and want to read every object. |

Both do exactly the same thing. The words you need:

- **Pod**: one running copy of a container. **Deployment**: keeps a pod running and replaces it on upgrades.
- **StatefulSet**: like a Deployment but for a database: it keeps a stable name and its own disk.
- **Service**: a permanent address inside the cluster in front of pods. **Ingress**: the public front door.
- **Secret / ConfigMap**: settings handed to pods. Secrets are for passwords and keys.
- **Helm chart / release**: a packaged install recipe / one installed copy of it.

```
 browser ──https──▶ Ingress ──/api, /ws──▶ Service krikbuzz-server ──▶ Pod server ──▶ Postgres (StatefulSet + disk)
                       └──────/ (only if the website is on)──▶ Service krikbuzz-web ──▶ Pod web
```

## One rule you must know: exactly ONE server

The match simulator runs **inside** the server process. Two server pods would be two simulators, and the
demo match would play at double speed. So:

- the server always has **1 replica** (the chart refuses `server.replicaCount` above 1),
- upgrades use **`strategy: Recreate`** (stop the old pod, then start the new one). Expect a few seconds
  of downtime per upgrade instead of two pods overlapping,
- there is no autoscaler.

This changes once Redis support exists.

## Prerequisites

- A Kubernetes cluster, version 1.27 or newer, and `kubectl` pointing at it (`kubectl get nodes` works).
  To try it on your laptop: [kind](https://kind.sigs.k8s.io) or Docker Desktop's Kubernetes.
- [Helm 3](https://helm.sh/docs/intro/install/) (`helm version`), if you use the chart.
- For the bundled database: a default **StorageClass** (`kubectl get storageclass` shows one marked
  `(default)`). Most clusters have one.
- For a public address: an **ingress controller** ([ingress-nginx](https://kubernetes.github.io/ingress-nginx/)
  is assumed) and, for automatic HTTPS, [cert-manager](https://cert-manager.io) with a ClusterIssuer.
- Images: published by the CI pipeline to `ghcr.io/cheetos-gif/krikbuzz-server` and
  `ghcr.io/cheetos-gif/krikbuzz-web`. If your packages are private, create a pull secret and set
  `imagePullSecrets` (see Troubleshooting).

## Install with Helm

### From the published chart (OCI registry)

```sh
helm install krikbuzz oci://ghcr.io/cheetos-gif/charts/krikbuzz \
  --version 0.1.0 \
  --namespace krikbuzz --create-namespace
```

`--version` is the **chart** version. The chart's default image tag matches the version it was published
with (for a release chart, `vX.Y.Z`), so you get the app that chart was built for.

### From this folder

```sh
helm install krikbuzz deploy/helm/krikbuzz \
  --namespace krikbuzz --create-namespace \
  --set server.image.tag=latest
```

An unpackaged chart defaults to the tag `latest`; use `sha-<commit>` or `vX.Y.Z` to pin another one.

### Check it

```sh
kubectl -n krikbuzz get pods          # wait for server and postgres to show 1/1 Running
helm test krikbuzz -n krikbuzz        # a short pod calls /api/health through the Service
kubectl -n krikbuzz port-forward svc/krikbuzz-server 3000:3000
curl http://localhost:3000/api/health            # {"status":"ok"}
curl http://localhost:3000/api/health/details
```

The first start takes up to a minute: the server waits for Postgres, then prepares the database.

The defaults install the server and a bundled Postgres only. The JWT signing key and the database password
are generated for you and **kept the same on every upgrade** (so nobody is logged out). Read them with the
commands that `helm install` prints (`helm get notes krikbuzz -n krikbuzz` shows them again).

## Settings people change

Set them with `--set key=value` or, better, a file: `helm install ... -f my-values.yaml`.
Every setting is documented in [`values.yaml`](helm/krikbuzz/values.yaml); a typo or wrong type is
rejected immediately by `values.schema.json`.

| Setting | Default | What it does |
| --- | --- | --- |
| `server.image.tag` / `web.image.tag` | chart's appVersion | Which image version to run (`vX.Y.Z`, `sha-abc1234`, `latest`). |
| `server.config.CORS_ORIGINS` | empty | Websites allowed to call the API, e.g. `https://krikbuzz.vercel.app,https://*.vercel.app`. |
| `server.config.ADMIN_EMAILS` | empty | Emails that become admins. Can also come from the Secret (see below). |
| `server.config.TRUST_PROXY` | `"1"` | Proxies in front of the server. `0` if you expose the Service directly. |
| `server.config.CLIENT_IP_HEADER` | empty (off) | Header that carries the client address (see below). |
| `server.config.MATCH_OVERS`, `BALL_INTERVAL_MS`, `RUN_SIMULATOR` | `10`, `2500`, `1` | The demo match. |
| `server.config.LLM_BASE_URL`, `LLM_MODEL_FAST`, `LLM_MODEL_SMART`, `ASK_/MODERATION_/SUMMARY_LLM_PER_*` | see file | AI provider, the models for Ask, moderation and summaries, and their budget caps. |
| `server.config.COMMENTARY_MODE`, `LLM_MODEL_COMMENTARY`, `LLM_MODEL_COMMENTARY_FALLBACK`, `COMMENTARY_LLM_PER_DAY` / `_PER_MIN` | `over`, `openai/gpt-oss-20b`, `openai/gpt-oss-120b`, 90 / 10 | AI commentary: one call per finished over (`ball` = one call per ball, paid plan). Its own models and limits (per model), never the Ask models. Empty = default. |
| `secrets.llmApiKey` | empty | AI provider key (stored in a Secret). Empty = built-in fallbacks. |
| `secrets.jwtSecret` | generated | Login signing key, 32+ characters. Leave empty to generate. |
| `secrets.existingSecret` | empty | Use a Secret you created instead (see below). |
| `postgres.enabled` | `true` | `false` = use your own database (`externalDatabase`). |
| `postgres.persistence.size` / `storageClassName` | `5Gi` / cluster default | The database disk. |
| `externalDatabase.url` / `.host` / `.port` | empty | Connection string, plus where to wait for it. |
| `web.enabled` | `false` | Also run the website in the cluster. |
| `web.apiUrl` / `web.wsUrl` | empty | Backend address the website uses. Empty = same host as the page. |
| `ingress.enabled` / `.host` / `.className` | `false` / empty / `nginx` | The public front door. |
| `ingress.tls.enabled` / `.clusterIssuer` / `.secretName` | `false` | HTTPS, optionally with cert-manager. |
| `networkPolicy.enabled` | `false` | Lock down who can talk to Postgres, server and website. |
| `server.resources`, `postgres.resources`, `web.resources` | see file | CPU and memory requests/limits. |

### Taking the client address from a header (`CLIENT_IP_HEADER`)

The server limits requests and sockets per client address. By default it works out that address from the
socket and `TRUST_PROXY` (the last entries of `X-Forwarded-For`).

Some proxies in front of the cluster put the client address in a header of their own. Name that header and
the server uses it:

```yaml
server:
  config:
    CLIENT_IP_HEADER: x-client-ip   # the name your proxy uses; any case, the server lowercases it
```

- The address is the **first** comma-separated value of the header, with spaces removed.
- A request without the header, or with an empty one, falls back to the `TRUST_PROXY` rule. No request loses
  its address.
- The same rule applies to the HTTP rate limits and to the per-address WebSocket cap.
- Empty (the default) means off. The behaviour is then the same as before this setting existed.

**Use it only if every request passes through a proxy that always sets, or overwrites, that header.** If a
client can reach the server without passing through that proxy, it can write the header itself. It then
chooses its own rate-limit bucket and avoids the limits. Check this before you enable it. With
`networkPolicy.enabled`, only the ingress controller can reach the server pod. That does not protect the
ingress controller itself: it must also accept traffic only from your proxy.

## Using an existing Secret (nothing secret in your values file)

Create the Secret yourself, so the password never touches a file or your shell history file:

```sh
kubectl -n krikbuzz create secret generic krikbuzz-secrets \
  --from-literal=JWT_SECRET="$(openssl rand -base64 48 | tr -d '=+/\n')" \
  --from-literal=LLM_API_KEY="your-ai-provider-key"        # optional: leave this line out for no AI key

helm upgrade --install krikbuzz oci://ghcr.io/cheetos-gif/charts/krikbuzz --version 0.1.0 \
  -n krikbuzz --set secrets.existingSecret=krikbuzz-secrets
```

Different key names? Map them: `--set secrets.keys.jwtSecret=my-jwt-key`. The same works for the bundled
database password: `--set postgres.auth.existingSecret=my-pg --set postgres.auth.secretKey=password`.
The chart cannot see inside a Secret you own, so after editing one run
`kubectl -n krikbuzz rollout restart deploy/krikbuzz-server`.

### Admin emails from the Secret (optional)

Admin emails can live in the same Secret instead of the values file. Add the key `ADMIN_EMAILS` to your
Secret, with a comma-separated list as the value:

```sh
kubectl -n krikbuzz create secret generic krikbuzz-secrets \
  --from-literal=JWT_SECRET="..." \
  --from-literal=ADMIN_EMAILS="admin@example.com,second@example.com"
```

- The key is optional. A Secret without it still starts the server.
- A key in the Secret **wins** over `server.config.ADMIN_EMAILS`. This holds even when its value is empty.
  An empty value therefore removes all admins.
- If the Secret has no such key, `server.config.ADMIN_EMAILS` applies as before.
- A different key name? Set `secrets.keys.adminEmails`, for example `--set secrets.keys.adminEmails=my-admins`.

## Using an external database

Keep Postgres outside the cluster (a managed database, or another server):

```sh
kubectl -n krikbuzz create secret generic krikbuzz-secrets \
  --from-literal=JWT_SECRET="$(openssl rand -base64 48 | tr -d '=+/\n')" \
  --from-literal=DATABASE_URL='postgres://krikbuzz:REPLACE_ME@db.example.com:5432/krikbuzz?sslmode=require'

helm upgrade --install krikbuzz deploy/helm/krikbuzz -n krikbuzz \
  --set postgres.enabled=false \
  --set secrets.existingSecret=krikbuzz-secrets \
  --set externalDatabase.host=db.example.com      # only used to wait for the database before starting
```

The server creates and migrates its tables itself on boot. With `postgres.enabled=false` no StatefulSet,
disk or Postgres Secret is created.

## Enabling the website

Production serves the website from Vercel, so it is off by default. To also serve it from the cluster, on the
same hostname as the API:

```yaml
# my-values.yaml
web:
  enabled: true          # apiUrl/wsUrl stay empty = "same host as the page"
ingress:
  enabled: true
  host: krikbuzz.example.com
```

The ingress then sends `/api` and `/ws` to the server and everything else to the website. With
`web.enabled: false` it sends everything to the server. To point the website at a different backend, set
`web.apiUrl=https://api.example.com` and `web.wsUrl=wss://api.example.com/ws`.

## Ingress and HTTPS example

```yaml
# my-values.yaml
ingress:
  enabled: true
  className: nginx
  host: krikbuzz.example.com
  tls:
    enabled: true
    clusterIssuer: letsencrypt-prod   # needs cert-manager; leave empty to bring your own TLS Secret
server:
  config:
    TRUST_PROXY: "1"                  # the ingress is the one proxy in front
    CORS_ORIGINS: "https://krikbuzz.vercel.app,https://*.vercel.app"
```

Point your DNS name at the ingress controller's address (`kubectl get svc -n ingress-nginx`). The chart already
adds `proxy-read-timeout` and `proxy-send-timeout` of 3600 seconds, because a WebSocket sits idle for long
stretches and the nginx default (60 s) would cut it. HTTPS is needed whenever the website is on `https://`
(browsers block `http://`/`ws://` calls from an HTTPS page).

## Upgrade, roll back, uninstall

```sh
# upgrade: new chart version, new image tag, or changed values. Pass your values file again every time
# (-f my-values.yaml); that is safer than --reuse-values, which would hide new defaults of a newer chart.
helm upgrade krikbuzz oci://ghcr.io/cheetos-gif/charts/krikbuzz --version 0.2.0 -n krikbuzz -f my-values.yaml

helm history krikbuzz -n krikbuzz          # list revisions
helm rollback krikbuzz 1 -n krikbuzz       # go back to revision 1

helm uninstall krikbuzz -n krikbuzz        # removes everything EXCEPT the database disk
kubectl -n krikbuzz delete pvc -l app.kubernetes.io/instance=krikbuzz   # also wipe the data
```

- Changing a ConfigMap value (or a Secret value given through Helm) restarts the server pod by itself.
- Upgrades restart the server with `Recreate`, so there is a short gap. The demo match carries on from where
  the database says it was: it is stored in Postgres, not in the pod.

### Uninstalling, and what happens to the data

`helm uninstall` removes everything **except the database disk**, which Kubernetes keeps on purpose so a
mistake does not destroy your data. The chart also deletes its **Secrets**, including the database password.
That combination has one trap, which was found by testing it: **the disk still holds a database created with
the old password, but a fresh install generates a new random one**, so the server cannot log in. It shows up as
`database: not reachable yet (28P01)` in the server log (`28P01` is Postgres' code for a wrong password).

Choose one of these **before** you uninstall:

| You want | Do this |
| --- | --- |
| **A clean start** (throw the data away) | `helm uninstall krikbuzz -n krikbuzz` then `kubectl -n krikbuzz delete pvc data-krikbuzz-postgres-0`. The next install starts a new, empty database. |
| **To keep the data** and reinstall later | **Save the password first:** `kubectl -n krikbuzz get secret krikbuzz-postgres -o jsonpath='{.data.postgres-password}' \| base64 -d`. After reinstalling, pass it back: `--set postgres.auth.password=THE_PASSWORD`. |
| **To avoid ever worrying about it** | Choose the password yourself on the very first install (`--set postgres.auth.password=...`, letters, digits and `. _ ~ -` only) or keep it in a Secret of your own (`postgres.auth.existingSecret`). Then reinstalling "just works". |

If you already uninstalled and lost a generated password, the data cannot be recovered through the chart:
delete the disk (first row) and start clean.

### When the database goes away

The server keeps running if Postgres restarts or disappears for a while. It logs the lost connection, gives
up on each query after at most 15 seconds, and **carries on by itself when the database returns**, from the
same ball. It does **not** need a restart. In a test, with the database completely down for 83 seconds there
were no restarts and no lost or repeated balls. Resuming can take up to about half a minute after Postgres is
back, because the cluster's DNS remembers "no such host" for a short time. The health endpoint
(`/api/health`) deliberately does not touch the database, so Kubernetes does not restart a healthy server just
because its database is briefly away.

## Plain manifests (no Helm)

```sh
# 1. Create the namespace and the two Secrets (see deploy/k8s/base/secret.example.yaml for the commands)
kubectl create namespace krikbuzz
kubectl -n krikbuzz create secret generic krikbuzz-server \
  --from-literal=JWT_SECRET="$(openssl rand -base64 48 | tr -d '=+/\n')"
kubectl -n krikbuzz create secret generic krikbuzz-postgres \
  --from-literal=postgres-password="$(openssl rand -hex 24)"

# 2. Preview, then apply. The example overlay pins image tags and sets a hostname: copy and edit it.
kubectl kustomize deploy/k8s/overlays/example
kubectl apply -k deploy/k8s/overlays/example
```

`base/` is the whole app with the website and an ingress for `krikbuzz.example.com`; `overlays/example/`
shows how to pin image tags, change a setting and set your own host without editing the base. The same
rules apply: one replica, `Recreate`, health probes, non-root, read-only file system.

## Logs and looking around

```sh
kubectl -n krikbuzz logs deploy/krikbuzz-server -f              # live server log
kubectl -n krikbuzz logs deploy/krikbuzz-server --previous      # the log of the run before a crash
kubectl -n krikbuzz logs statefulset/krikbuzz-postgres
kubectl -n krikbuzz logs deploy/krikbuzz-server -c wait-for-postgres   # the "waiting for Postgres" step
kubectl -n krikbuzz describe pod -l app.kubernetes.io/component=server # events: why a pod is not starting
kubectl -n krikbuzz get events --sort-by=.lastTimestamp
```

## Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `helm install` says `server.replicaCount: Must be less than or equal to 1` | You asked for more than one server. | Remove the setting. Two simulators would break the demo match. |
| Server pod `Init:0/1` for a long time | Postgres is not ready (or the external host is wrong). | `kubectl logs <pod> -c wait-for-postgres`; check the Postgres pod and, for an external DB, `externalDatabase.host`/`port`. |
| Pod `CrashLoopBackOff`, log says `JWT_SECRET is too weak` / `is not set` | Your Secret has a short or missing key. | Use 32+ random characters under the key `JWT_SECRET` (or the name in `secrets.keys.jwtSecret`). |
| Pod `CreateContainerConfigError` | A Secret or key it refers to does not exist. | `kubectl describe pod`; create the Secret or fix `secrets.existingSecret` / `secrets.keys.*`. |
| Server log: `password authentication failed` | The disk kept an old Postgres password (it is read only on first creation). | Reinstall with the old password, or delete the PVC to start fresh (loses data). |
| `ImagePullBackOff` | Tag does not exist yet, or the package is private. | Check the tag on the GitHub Packages page; for private ones: `kubectl create secret docker-registry ghcr --docker-server=ghcr.io --docker-username=USER --docker-password=TOKEN` then `--set 'imagePullSecrets[0].name=ghcr'`. |
| Postgres pod `Pending` | No default StorageClass, or no free disk. | `kubectl get pvc,storageclass`; set `postgres.persistence.storageClassName`. |
| Site loads but the live score never updates through the ingress | WebSocket cut or `/ws` not routed. | Keep the `proxy-*-timeout` annotations; check `ingress.host` and that you did not replace the path rules. |
| Everyone shares one rate limit / `429` too early | `TRUST_PROXY` is 0 behind an ingress. | Set `server.config.TRUST_PROXY: "1"`. |
| Browser: CORS error | Website origin missing from the allow-list. | Add it to `server.config.CORS_ORIGINS`, upgrade (the pod restarts). |
| Ingress has no address / 404 | No ingress controller, wrong `className`, or DNS not pointing there. | `kubectl get ingressclass`, `kubectl describe ingress -n krikbuzz`. |
| Certificate never becomes ready | cert-manager cannot reach the host over HTTP, or the issuer name is wrong. | `kubectl describe certificate -n krikbuzz`; check DNS and `ingress.tls.clusterIssuer`. |
| `helm test` fails | The server is not healthy yet, or a NetworkPolicy blocks the test pod. | Wait for the pod to be Ready; look at `kubectl logs krikbuzz-test-health -n krikbuzz`. |
| Match restarts / doubles speed | More than one server is running. | `kubectl get pods -l app.kubernetes.io/component=server` must show exactly one. |
