# Ortinga Drive — Redeploy Runbook (OpenAI / Codex & Operators)

> **Purpose:** Deterministic, agent-safe redeployment procedure for **Ortinga Drive** on Cloudflare Workers (primary) and Docker Compose / Node (self-hosted).
> Designed to be executed directly by **OpenAI Codex / ChatGPT agents** or human operators without guesswork, secret leaks, or broken migrations.

---

## 0. Hard Safety Rules (Read First)

1. **Never commit private deployment config or secrets:**
   - `wrangler.jsonc` and `.env` are gitignored on purpose. Never force-add them, never paste KV namespace IDs, custom domains, API keys, or tokens into tracked files, commits, PRs, or issues.
2. **Never deploy from an unverified or dirty state:**
   - Only deploy `main` (or an explicitly requested commit) after `git status` is clean of unintended edits and all pre-deploy checks pass.
3. **Never skip the `wrangler.jsonc` binding & migration diff:**
   - Always diff local `wrangler.jsonc` against [`wrangler.example.jsonc`](../wrangler.example.jsonc) before deploying.
   - **Critical (`ProfileSync` Durable Object):** Deploying without the `PROFILE_SYNC` Durable Object binding + `profile-sync-v1` SQLite migration breaks profile writes (`HTTP 503`). Never delete or rename existing entries in `migrations`; only append new tags. See [`docs/workers-profile-sync.md`](workers-profile-sync.md).
4. **Cloud sandbox / missing credentials check:**
   - Run `npx wrangler whoami` before attempting a Cloudflare deploy.
   - If running in an isolated cloud sandbox (no Cloudflare OAuth session, no `CLOUDFLARE_API_TOKEN`, or no outbound network to `api.cloudflare.com`), **stop immediately** after local verification and report that authentication / network access is required — never try to bypass auth or fabricate deploy output.
5. **Never upload `dist/.vite/manifest.json`:**
   - `BUNDLE_REPORT=1 npm run build` emits `dist/.vite/manifest.json` for `scripts/check-bundle.mjs`. Always run a clean `npm run build` **without** `BUNDLE_REPORT=1` right before `npx wrangler deploy`.

---

## 1. Pre-Deploy Sync & Config Audit

```bash
# 1. Sync main cleanly
git fetch origin
git checkout main
git pull --ff-only origin main
git status --short
```

If dependencies changed in `package-lock.json` since the last local run:

```bash
npm ci
```

Inspect your local gitignored `wrangler.jsonc` against [`wrangler.example.jsonc`](../wrangler.example.jsonc) and verify **all** of the following are present:

- `main`: `"server/cf-entry.ts"`
- `kv_namespaces`: `TELEMETRY_KV` bound to your existing namespace ID (required for telemetry and one-time legacy profile and route imports)
- `durable_objects.bindings`: `{ "name": "PROFILE_SYNC", "class_name": "ProfileSync" }`
- `migrations`: `{ "tag": "profile-sync-v1", "new_sqlite_classes": ["ProfileSync"] }` (preserve any older migration tags if present)
- `assets`: `directory: "./dist"`, `binding: "ASSETS"`, `not_found_handling: "single-page-application"`, `run_worker_first: ["/api/*"]`
- `observability`: `enabled: true` and `traces.enabled: true`

---

## 2. Pre-Deploy Verification Gate (Matches CI)

Run every command below from the repository root and abort if any step fails:

```bash
npm run typecheck
npm run lint
npm run format:check
npm test
node --test tests/workers/profileSync.integration.mjs
```

Run the bundle budget check (see [`docs/build-budget.md`](build-budget.md)):

- **Bash / zsh:**
  ```bash
  BUNDLE_REPORT=1 npm run build && node scripts/check-bundle.mjs
  ```
- **PowerShell (Windows):**
  ```powershell
  $env:BUNDLE_REPORT = "1"
  npm run build; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  node scripts/check-bundle.mjs
  ```

*(Optional before major UI releases: run `npm run test:e2e` to execute the full Playwright browser suite.)*

---

## 3. Redeploy — Cloudflare Workers (Primary)

### 3.1 Verify Wrangler Authentication

```bash
npx wrangler whoami
```

If not signed in, stop (for unattended agents) or authenticate interactively via `npx wrangler login` (or set `CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID` in the environment).

### 3.2 Clean Production Build (Stamped with Commit SHA)

Set `WORKERS_CI_COMMIT_SHA` to the deployed commit hash so **Settings → Web-Build** in the PWA displays the exact 8-character SHA (see [`docs/release-and-recovery.md`](release-and-recovery.md)), and clear `BUNDLE_REPORT` so `dist/.vite/manifest.json` is not published:

- **Bash / zsh:**
  ```bash
  WORKERS_CI_COMMIT_SHA="$(git rev-parse HEAD)" BUNDLE_REPORT="" npm run build
  npx wrangler deploy
  ```
- **PowerShell (Windows):**
  ```powershell
  $env:BUNDLE_REPORT = ""
  $env:WORKERS_CI_COMMIT_SHA = (git rev-parse HEAD)
  npm run build; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  npx wrangler deploy
  ```

### 3.3 Verify Deploy Output

Confirm the `wrangler deploy` output reports:

- All three expected bindings:
  - `env.PROFILE_SYNC (ProfileSync)` — Durable Object
  - `env.TELEMETRY_KV (<your-kv-id>)` — KV Namespace
  - `env.ASSETS` — Assets
- Expected custom domain / trigger route
- A new **Version ID** (record this Version ID + commit SHA in your deployment summary)

### 3.4 Post-Deploy Smoke Checks

1. **Health endpoint:** Check `GET https://<your-domain>/api/health` (note: if protected by Cloudflare Zero Trust Access, unauthenticated CLI requests will return a Cloudflare Access redirect — verify in an authenticated browser session).
2. **Web-Build stamp & PWA update:** Open the live app, accept the PWA update banner if shown, and confirm **Settings → Web-Build** matches `git rev-parse --short=8 HEAD`.
3. **Profile Sync check (especially on first upgrade to `ProfileSync` DO):** Load the app and confirm favorites, vehicles, and settings load cleanly and a reversible edit persists across reload.
4. **Route handoff** — While parked, send a test route and confirm that the receiving device loads the same destination and stop targets. Verify that the Worker uses the existing `PROFILE_SYNC` binding for both the profile and active route.
5. **Workers logs/traces:** If anything looks off, run `npx wrangler tail` while reproducing the request.

### 3.5 Rollback (Cloudflare Workers)

Before rolling back, verify that the target version reads both the profile and the
active route from the same Durable Object namespace. A build with profile sync alone
can still read a stale route from KV. Keep traffic off old KV writers during cutover.

```bash
npx wrangler deployments list
npx wrangler rollback
```

> **Migration Warning:** Once `ProfileSync` has imported `user_profile_sync_v1` from KV into SQLite Durable Object storage, **only roll back to a Worker version that also uses the `PROFILE_SYNC` Durable Object**. Rolling back to a pre-DO version would revert clients to the stale pre-migration KV snapshot. See [`docs/workers-profile-sync.md`](workers-profile-sync.md).

---

## 4. Redeploy — Docker Compose / Self-Hosted Node

1. **Back up FileKV first** before upgrading a self-hosted NAS/Docker instance — follow the exact stop/copy/checksum procedure in [`docs/release-and-recovery.md`](release-and-recovery.md).
2. Rebuild and restart the container:

   ```bash
   git pull --ff-only origin main
   docker compose up -d --build
   ```

3. Verify `GET http://<your-host>:8787/api/health`, check `docker compose logs --tail=50 ortinga-drive`, and verify a reversible profile edit survives `docker compose restart ortinga-drive`.

---

## 5. Android Auto Release Note

`npx wrangler deploy` deploys **only** the Web PWA and Workers API.
Signed Android Auto Play Console release bundles (`.aab`) are built automatically by [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) on pushes to `main` when the repository signing secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) are configured. Download the `ortinga-drive-release-aab` artifact from the passing `main` GitHub Actions run.

---

## 6. Copy-Paste Agent Prompt (OpenAI / Codex)

Use this prompt whenever you want an OpenAI / Codex agent to perform a safe redeploy:

```text
Follow docs/REDEPLOY.md strictly from start to finish:
1. Pull latest origin/main cleanly and summarize new commits since the last deploy.
2. Compare local wrangler.jsonc against wrangler.example.jsonc (especially PROFILE_SYNC Durable Object, migrations, and TELEMETRY_KV) without leaking or committing private IDs.
3. Run all pre-deploy checks (typecheck, lint, format:check, vitest, profileSync.integration.mjs, BUNDLE_REPORT=1 build + check-bundle.mjs).
4. Run a clean production build with BUNDLE_REPORT unset and WORKERS_CI_COMMIT_SHA set to HEAD, verify `npx wrangler whoami`, and run `npx wrangler deploy`.
5. Report the deployed commit SHA, Wrangler Version ID, active bindings, and any follow-up actions.
```
