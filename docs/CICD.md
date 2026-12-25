# CI/CD: how code gets from a commit to a running server

**CI** (continuous integration) = every change is automatically checked, tested and built.
**CD** (continuous delivery) = a change that passes is automatically packaged, published and, if you want,
deployed. Everything lives in one file: `.github/workflows/ci-cd.yml` (the workflow is called **CI/CD**).

> **Status (23 Dec 2026).** The whole pipeline has run successfully on GitHub for `main`, including the publish
> stage: both images and the Helm chart were pushed to `ghcr.io/cheetos-gif/`, with build provenance attached,
> and are readable without logging in. A job that installs the chart into a real throwaway Kubernetes cluster
> (`chart-install`) also passes: install, `helm test`, non-root and read-only checks, and a database outage the
> match rides out with no restart. **Not yet exercised on GitHub:** the two deploy jobs (they are switched
> off until you set the variables below) and a `v*` release tag.
>
> Early runs also showed the vulnerability gate doing its job: it failed the build on high-severity findings
> inside the `npm` tool bundled in the base Node image. The fix was to remove npm from the runtime image
> (the server never runs it) and apply Alpine's security patches.

## The stages

```
 commit / pull request / tag
          │
          ▼
 ┌─ 1 CHECKS (run in parallel, no services needed) ─────────────────────────────┐
 │  lint            actionlint · hadolint · docker compose config               │
 │  manifests       helm lint + template + kubeconform · kustomize + kubeconform│
 │  secrets-scan    gitleaks over the whole git history                         │
 │  dependencies    npm ci (lockfile) + npm audit  (server and web)             │
 └───────────────────────────────────┬──────────────────────────────────────────┘
                                     ▼  all four must pass
 ┌─ 2 TEST ─────────────────────────────────────────────────────────────────────┐
 │  test-server     npm test against a real Postgres 16                         │
 │  test-web        npm test + npm run build                                    │
 └───────────────────────────────────┬──────────────────────────────────────────┘
                                     ▼
 ┌─ 3 BUILD (two jobs in parallel) ──────────────────────────────────────────────┐
 │  build           build both Docker images (nothing is pushed)                 │
 │                  smoke-test them: start server + Postgres, call the API       │
 │                  Trivy vulnerability scan of both images                      │
 │  chart-install   create a real throwaway Kubernetes cluster (kind), install   │
 │                  the Helm chart, run helm test, check non-root + read-only,   │
 │                  take the database away for 25 s and check the match resumes  │
 └───────────────────────────────────┬──────────────────────────────────────────┘
                                     ▼  only for a push to main or a v* tag
 ┌─ 4 PUBLISH ──────────────────────────────────────────────────────────────────┐
 │  push images to ghcr.io (+ SBOM, provenance, signed attestation)             │
 │  push the Helm chart to ghcr.io (OCI)                                        │
 └───────────────────────────────────┬──────────────────────────────────────────┘
                                     ▼  only if you switched it on
 ┌─ 5 DEPLOY (optional) ────────────────────────────────────────────────────────┐
 │  deploy-vm    SSH to the VM, docker compose pull + up                        │
 │  deploy-k8s   helm upgrade --install on your cluster                         │
 │  then: curl <HEALTH_URL>/api/health                                          │
 └──────────────────────────────────────────────────────────────────────────────┘

 pipeline-ok  = one final job that is green only if everything above that ran was green
```

`needs:` in the YAML is what links the stages: a job whose `needs` failed never starts. So a typo found in
stage 1 costs seconds, not a 10-minute image build.

## What each check catches

| Job / step | Catches | Stage |
| --- | --- | --- |
| actionlint | Mistakes in the workflow file itself (bad syntax, unknown `needs`, shell errors in `run:` scripts). | 1 |
| hadolint | Bad habits in a Dockerfile (unpinned base images, missing `--no-cache`...). Settings: `.hadolint.yaml`. | 1 |
| docker compose config | A compose file that does not parse, or uses a `${VARIABLE}` that is never defined. Starts nothing. | 1 |
| helm lint --strict | A broken chart: bad YAML, missing fields, warnings. | 1 |
| helm template + kubeconform | The chart renders to manifests that the Kubernetes API would reject (wrong field names, wrong types). | 1 |
| chart-install (real cluster) | A chart that renders fine but **does not work when installed**: pods that never become ready, an init container stuck forever, a server that crashes or freezes when its database restarts, a filesystem that is not really read-only. Found two real bugs in this project the first time it was run by hand. | 3 |
| "chart refuses replicaCount > 1" | Someone weakened the guard that keeps the match simulator to one process. | 1 |
| "chart interface stays stable" | A rename or removal of a value key, resource name, volume claim template or the `Recreate` strategy that other deployments depend on. The step renders the chart with every one of those keys set and checks the result. | 1 |
| "ADMIN_EMAILS can come from the existing Secret" | The optional `ADMIN_EMAILS` Secret reference becoming required (a Secret without the key would then stop the server), or ignoring `secrets.existingSecret`. | 1 |
| kustomize + kubeconform | Same as above for the plain manifests in `deploy/k8s`. | 1 |
| gitleaks | A password, key or token committed to git, **including in old commits**. | 1 |
| npm ci | `package.json` and `package-lock.json` disagree (someone edited one and not the other). | 1 |
| npm audit | A production dependency with a known HIGH/CRITICAL security hole. | 1 |
| Server tests | Logic bugs in the API, WebSocket, scoring, auth, against a real database. | 2 |
| Website tests + build | A broken UI test or a build that does not compile. | 2 |
| Image build | A Dockerfile that no longer builds. | 3 |
| Server smoke test | The image starts in production mode, `/api/health` returns exactly `{"status":"ok"}`, and the demo match produces a ball within 15 s (the simulator is alive). Runs with a read-only file system, like in production. | 3 |
| Web smoke test | nginx starts, `/healthz` says `ok`, and `API_URL` really ends up in `/config.js` (one image for every environment). | 3 |
| Trivy | A fixable HIGH/CRITICAL vulnerability in the base image or packages inside our images. Unfixable ones are skipped, because nobody can act on them. | 3 |
| Post-deploy curl | The new version was deployed but is not answering. | 5 |

## What runs when

| Event | Stages that run |
| --- | --- |
| **Pull request** | 1, 2, 3, then `pipeline-ok`. Nothing is published or deployed. |
| **Push to `main`** (a merged PR) | 1, 2, 3, **4 publish**, then 5 if switched on. |
| **Push of a tag `v*`** (a release) | 1, 2, 3, **4 publish**, then 5 if switched on. |
| Push to any other branch | Nothing, unless you open a pull request (that avoids running everything twice). |

Tags the publish stage puts on the images (`<owner>` is the lowercase GitHub owner, `cheetos-gif`):

| Tag | When | Example |
| --- | --- | --- |
| `sha-<7 characters of the commit>` | every publish | `ghcr.io/cheetos-gif/krikbuzz-server:sha-1a2b3c4` |
| `main` | push to main | `...:main` |
| `latest` | push to the default branch only | `...:latest` |
| `vX.Y.Z` and `X.Y` | a `vX.Y.Z` tag | `...:v1.0.0`, `...:1.0` |

The Helm chart goes to `oci://ghcr.io/cheetos-gif/charts/krikbuzz`. Its version is `1.0.0` for the tag
`v1.0.0`, and `0.0.0-sha.<short>` for a normal main build. Its `appVersion` is the image tag, so installing a
chart installs the images published in the same run.

Concurrency: a newer push to the *same pull request* cancels the older run (it is obsolete). Runs on `main` and
tags are never cancelled, so a publish or deploy is never cut in half.

## One-time setup in GitHub

Open the repository, then **Settings**.

### 1. Allow the pipeline to run and to publish

- **Actions > General > Workflow permissions**: either setting works. The workflow asks for exactly the
  permissions it needs, job by job.
- **Cost**: the repository is public, so GitHub Actions minutes are free. (On a private repository Actions
  uses your account's included minutes, and a failed payment makes every job fail before it starts with
  "recent account payments have failed".)

### 2. Secrets (Settings > Secrets and variables > Actions > Secrets)

You need **none** of these to run stages 1-4. Create them only for the deploy stage. Never paste a secret into a
file in the repository or into an issue.

| Secret | Used by | What it is |
| --- | --- | --- |
| `VM_HOST` | deploy-vm | Hostname or IP of the VM. |
| `VM_USER` | deploy-vm | The Linux user that owns the checkout and may run `docker`. |
| `VM_SSH_KEY` | deploy-vm | The **private** key (whole file, including the `BEGIN`/`END` lines) of a key pair made only for deploying. Put the public half in that user's `~/.ssh/authorized_keys`. Create it with `ssh-keygen -t ed25519 -f deploy_key -C krikbuzz-deploy -N ""`. |
| `VM_KNOWN_HOSTS` | deploy-vm | The VM's host key, so GitHub can tell it is really your VM. Get it with `ssh-keyscan -t ed25519 <VM_HOST>`, **compare the fingerprint with `ssh-keygen -lf` on the VM**, then paste the line. |
| `KUBE_CONFIG` | deploy-k8s | A kubeconfig file for a service account that may install into the `krikbuzz` namespace, **base64-encoded**: `base64 -w0 kubeconfig` (macOS: `base64 -i kubeconfig`). |

`GITHUB_TOKEN` is created by GitHub for every run automatically; do not create it.

### 3. Variables (same page, **Variables** tab)

Variables are not secret. All are optional.

| Variable | Used by | Meaning |
| --- | --- | --- |
| `DEPLOY_VM` | deploy-vm | Set to `true` to switch the VM deploy on. Anything else = off. |
| `VM_DEPLOY_PATH` | deploy-vm | Where the repository is cloned on the VM, e.g. `/home/ubuntu/krikbuzz` (the workflow runs in `<path>/deploy`). Required when `DEPLOY_VM` is `true`. |
| `DEPLOY_K8S` | deploy-k8s | Set to `true` to switch the Kubernetes deploy on. |
| `HELM_VALUES_FILE` | deploy-k8s | Path inside this repository of a Helm values file for production, e.g. `deploy/helm/values-prod.yaml`. It is committed, so it must contain **no secrets**: point the chart at a Secret you created in the cluster with the chart's `existingSecret` options. |
| `HEALTH_URL` | both deploys | Public base URL of the backend, e.g. `https://krikbuzz.example.org` (no trailing path). After a deploy the pipeline calls `<HEALTH_URL>/api/health`, retrying for about a minute. Leave unset to skip. |

### 4. Environment

**Settings > Environments > New environment > `production`.** Both deploy jobs use it. Optional but
recommended: tick **Required reviewers** and add yourself. Then every deployment pauses until you click
**Approve**. (Secrets may be stored on the environment instead of the repository; the workflow finds them
either way.)

### 5. Require the pipeline before merging

**Settings > Branches > Add branch protection rule** for `main`: tick *Require status checks to pass* and
select the single check **`pipeline-ok`** (it appears in the list after the workflow has run once). It is
green only when every job that ran was green, so you never need to list the others.

### 6. After the first publish: make the images public (optional)

New GHCR packages are **private**. If anyone (or a cluster, or a VM) should pull without logging in, open
the profile or organisation page > **Packages** > each package (`krikbuzz-server`, `krikbuzz-web`,
`charts/krikbuzz`) > **Package settings** > **Change visibility** > Public. Otherwise those machines must run
`docker login ghcr.io` with a token that has `read:packages`.

### 7. Optional: security tab

The Trivy results are uploaded to **Security > Code scanning**. On a private repository that needs GitHub
Advanced Security. Without it the upload step shows a warning and the pipeline carries on; the Trivy check itself
still fails the build on problems.

## How to cut a release

```sh
git checkout main && git pull
git tag v1.0.0
git push --tags        # or: git push origin v1.0.0
```

The tag starts the pipeline. When it is green, `ghcr.io/cheetos-gif/krikbuzz-server:v1.0.0` (and `:1.0`, and
`:latest` if main is the default branch) and the chart version `1.0.0` exist. Tags must look like `v1.2.3` (or
`v1.2.3-rc.1`); the publish job refuses anything else on purpose, because Helm only accepts semantic versions.

A tag cannot be edited. If a release is wrong, fix the code and tag `v1.0.1`.

## How to pull what was published

```sh
docker pull ghcr.io/cheetos-gif/krikbuzz-server:v1.0.0
docker pull ghcr.io/cheetos-gif/krikbuzz-web:v1.0.0
helm pull oci://ghcr.io/cheetos-gif/charts/krikbuzz --version 1.0.0

# Install the chart straight from the registry:
helm install krikbuzz oci://ghcr.io/cheetos-gif/charts/krikbuzz --version 1.0.0 \
  --namespace krikbuzz --create-namespace
```

For a private package, log in first: `echo <token> | docker login ghcr.io -u <github-user> --password-stdin`
(and `helm registry login ghcr.io ...` for the chart).

Each publish job also prints the exact **digests** and ready-to-paste pull commands on the run's summary page.
A digest (`@sha256:...`) names one exact image forever, unlike a tag.

To verify an image really was built by this repository's workflow (the signed provenance):

```sh
gh attestation verify oci://ghcr.io/cheetos-gif/krikbuzz-server:v1.0.0 --owner Cheetos-gif
```

## The optional deploy stage

Both deploy jobs are **off** until you create their variable, so the pipeline works with nothing configured.
They only start after a successful publish, so they only run for `main` and `v*` tags. They deploy the commit's
`sha-<short>` image tag, which is exact and never moves.

- **deploy-vm**: connects with SSH and, inside `<VM_DEPLOY_PATH>/deploy`, runs
  `KRIKBUZZ_TAG=sha-<short> docker compose pull` and `... docker compose up -d --remove-orphans`. It then writes
  the tag into the VM's `.env` (`KRIKBUZZ_TAG=...`) so a reboot restarts the same version. It only updates
  *images*. If `deploy/docker-compose.yml` or `Caddyfile` change, run `git pull` on the VM yourself.
  The SSH connection uses `StrictHostKeyChecking=yes` with the key from `VM_KNOWN_HOSTS`. There is no "accept any
  host" shortcut.
- **deploy-k8s**: runs `helm upgrade --install krikbuzz oci://ghcr.io/<owner>/charts/krikbuzz --version <chart
  version> --namespace krikbuzz --create-namespace --atomic --timeout 5m`, with `server.image.tag` and
  `web.image.tag` set. `--atomic` means: if the new version is not healthy after 5 minutes, Helm rolls back by
  itself. The cluster's API address must be reachable from GitHub's runners. The server runs as **one** copy with
  the `Recreate` strategy, so a deploy has a few seconds of downtime. That is intended (two copies would run two
  match simulators).

## When a stage fails

Open the failed run (**Actions** tab), click the red job, open the red step. Fix, push, and the pipeline reruns.
"Re-run failed jobs" is enough for flaky network errors.

| Failed job | What it usually means | What to do |
| --- | --- | --- |
| **lint**: actionlint | The workflow file has an error. The message gives file, line and column. | Fix `.github/workflows/ci-cd.yml`. Run it locally: `docker run --rm -v "$PWD:/repo" -w /repo rhysd/actionlint:1.7.7`. |
| **lint**: hadolint | A Dockerfile rule was broken; the message starts with a code like `DL3008`. | Fix the Dockerfile. If a rule is wrong *for us*, add it to `.hadolint.yaml` with a comment saying why. |
| **lint**: compose config | A compose file is invalid or uses an undefined `${VAR}`. | Run `docker compose -f deploy/docker-compose.yml config` locally with `POSTGRES_PASSWORD=x DOMAIN=localhost` set. |
| **manifests** | The chart or manifests are invalid for Kubernetes (the kubeconform line names the resource and field). | Run the same `helm lint --strict`, `helm template ... \| kubeconform` locally. Missing `deploy/helm` or `deploy/k8s/base` also fails here, on purpose. |
| **manifests**: replicaCount | The chart accepts more than one server replica. | Restore the guard (see the comment in the chart's `validate.yaml`). Do **not** loosen the check. |
| **secrets-scan** | gitleaks found something that looks like a secret. The log shows file, commit and rule (the value is hidden). | **Treat the secret as leaked: rotate it** (new password/key). Removing it from the latest commit is not enough, because it stays in history. If it is a harmless test value, add a `.gitleaks.toml` allowlist or a `.gitleaksignore` entry. |
| **dependencies**: npm ci | `package.json` and the lockfile disagree. | Run `npm install` in that folder and commit the updated `package-lock.json`. |
| **dependencies**: npm audit | A production dependency has a HIGH or CRITICAL advisory. | `npm audit` shows the fix; usually `npm update <package>` or `npm audit fix`. Do not ignore it silently. |
| **test-server / test-web** | A test fails. | Download the `server-test-output` / `web-test-output` artifact from the bottom of the run page, or read the step log. Run the test locally. |
| **build**: image build | A Dockerfile instruction fails. | `docker build -f server/Dockerfile .` (the server image also builds the website, so build from the repo root) or `docker build web`. |
| **build**: server smoke test | The image builds but does not work: not healthy, wrong health body, or no demo ball within 15 s. The step prints the container log. | Usual causes: `JWT_SECRET` rules changed, a new required environment variable, a migration failing. |
| **build**: web smoke test | nginx did not start, or `/config.js` is wrong. | Check `web/docker/` and `docker logs` output in the step. |
| **build**: Trivy gate | A fixable HIGH/CRITICAL vulnerability. The table names the package and the fixed version. | Rebuild to pick up a patched base image (re-run), bump the dependency, or update the base image tag (Dependabot does this weekly). |
| **build**: "Upload ... to code scanning" is yellow | Code scanning is not available for this repository. | Nothing. It is allowed to fail on purpose. |
| **publish**: login or push denied | Wrong permissions, or a package that exists but is not linked to this repo. | In the package settings, give the repository **Write** access under "Manage Actions access". |
| **publish**: "Release tags must look like v1.2.3" | The tag is not a semantic version. | Delete the tag (`git push --delete origin <tag>`) and push a correct one. |
| **deploy-vm** | SSH failed, or compose failed on the VM. | "Host key verification failed" = `VM_KNOWN_HOSTS` is wrong or the VM was rebuilt. "Permission denied" = key not in `authorized_keys`. Otherwise read the remote output in the step; on the VM, `docker compose logs app`. |
| **deploy-k8s** | Helm could not install, or `--atomic` rolled back. | Read the step log, then on the cluster: `kubectl -n krikbuzz get pods`, `kubectl -n krikbuzz describe pod <name>`, `kubectl -n krikbuzz logs deploy/krikbuzz-server`. A rollback means the new pods never became ready (usually a missing Secret or a database that is not reachable). |
| **Post-deploy curl** | The deploy finished but `/api/health` is not answering. | Check `HEALTH_URL`, DNS, the ingress or Caddy, then the server logs. |
| **pipeline-ok** | A job above it failed. | Look at the first red job in the list; this one just summarises. |

## Choices worth knowing about

- **Action versions** are pinned to a major version tag (`actions/checkout@v7`). Dependabot proposes upgrades
  weekly. Trivy's action publishes only exact versions, so it is pinned to `v0.36.0`. The stricter option is to pin each
  action to a full 40-character commit SHA (`uses: actions/checkout@<sha> # v7`): a tag can be moved by whoever owns the
  action's repository, a SHA cannot. Dependabot can keep SHA pins updated too.
- **Why linters run as Docker images**: the version is fixed in one place (the `env:` block at the top of the
  workflow) and the same command works on a laptop.
- **Why publish rebuilds the images**: stage 3 builds with `push: false`; publish builds again with the layer
  cache (almost instant, same commit, so the same content) because a pushed image needs provenance and SBOM
  attached at push time.
- **Why only `publish` can write**: the top of the workflow gives every job read-only access. `packages: write` and
  the signing permission (`id-token`) are granted only to the one job that needs them.
- **Secrets are never printed.** They reach scripts as environment variables, never inside the script text, and the
  random secrets used in the smoke test are masked in the log.
- **One server only.** The match simulator must run in exactly one process until Redis support exists, so the
  chart refuses `replicaCount > 1` (and CI checks that it does) and there is no autoscaler.
- **Dependabot** (`.github/dependabot.yml`) opens one grouped pull request per week for Actions, npm packages and
  Docker base images. It runs through this same pipeline.
