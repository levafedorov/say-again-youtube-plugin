# CI/CD and Production Delivery Plan

**Updated:** 2026-07-22

Plan only — nothing in this document is implemented yet. It defines the target
delivery setup for SayAgain: how code gets verified (CI), how the backend and
the extension reach real users (CD), and how the dev and prod environments are
kept fully separate. Companion reading: T-32 in `docs/mvp/considerations.md`
(extension backend-URL injection), DD §5.5 (env-var contract). Visual overview
of every process and where things end up: `cicd-delivery-map.drawio` (same
folder; styled for the dark drawio theme).

Decisions fixed by Lev (2026-07-21): backend prod host = **Google Cloud Run**;
**two environments** (dev = everything that exists today, prod = new set);
prod deploys fire from a **manual button** (`workflow_dispatch`); Chrome Web
Store developer account does not exist yet — registration is a manual step in
the rollout, store publishing starts manual (CI builds the zip, Lev uploads).

---

## 1. Big picture

```
laptop ── git push ──> GitHub Actions CI (typecheck, unit tests, e2e, builds)
                                │ green
                                ▼
                   manual button (workflow_dispatch)
                     │                        │
                     ▼                        ▼
        (a) Docker image ──> Cloud Run   (b) extension zip ──> Lev uploads
            (backend, instant)               ──> Chrome Web Store review
                                                 (days) ──> users
```

Terms used throughout:

- **CI** (continuous integration) — a robot on GitHub that runs all checks on
  every push. It already exists (`.github/workflows/ci.yml`); this plan extends
  it. CI never touches prod and needs no production secrets.
- **CD** (continuous delivery) — a robot that ships verified code: builds a
  backend container and deploys it to Cloud Run; builds a store-ready extension
  zip. Triggered manually, never automatically.

The pipeline produces three artifacts: a **verified commit** (CI green), a
**backend container image** (deployable to Cloud Run), and an **extension zip**
(uploadable to the Chrome Web Store). Every section below serves one of these.

## 2. Environment model: dev vs prod

Two fully separate environments. "Dev" is exactly what exists today — nothing
about the current workflow changes. "Prod" is a second, parallel set of the
same services with its own keys and addresses.

| Plane | dev (today) | prod (new) |
|---|---|---|
| Supabase project | current free project | **new second free project** (free tier allows two) |
| Hosting region | existing dev region | **Frankfurt** — Supabase `eu-central-1`, Cloud Run `europe-west3` (same city). Single-region by design (free tier has no read replicas); co-locate backend + DB so the frequent server↔DB hop stays minimal. Region is fixed at project creation and can only be changed by migrating to a new project — chosen deliberately (Lev, 2026-07-24). |
| Supabase DB schema | applied manually (historical) | `supabase db push` inside the deploy button (§5.5) |
| Auth emails | Supabase Auth → **Resend** (custom SMTP set in the dev project's dashboard) | Supabase Auth → Resend on the prod project; needs a **verified sending domain** in Resend (the shared `resend.dev` address only mails your own account). SMTP config lives per-project in the Supabase dashboard, not in the repo/pipeline. |
| Auth redirect URLs / Google OAuth | dev extension ID: `https://<dev-id>.chromiumapp.org/` | prod extension ID — **known only after first CWS publish** (§6.5); Google OAuth client must list both |
| Stripe mode | test mode: test keys, test Payment Link, `stripe listen` forwards webhooks to localhost | **live mode**: live keys, live Payment Link, dashboard webhook endpoint → Cloud Run URL; separate `STRIPE_WEBHOOK_SECRET` |
| Stripe portal return | test-mode portal config | live-mode portal config; `STRIPE_PORTAL_RETURN_URL=https://www.youtube.com` (decision from Story 4.3) |
| GCP (Translate) | one GCP project, key file on laptop | **same GCP project** — deliberate MVP simplification (one project for Translate + Cloud Run); auth via attached service account, no key file (§3) |
| Backend | `localhost:3000` (`pnpm dev:backend`) | Cloud Run service URL (`https://…run.app`) |
| Extension build | `WXT_BACKEND_URL=http://localhost:3000`, test payment link | prod Cloud Run URL, live payment link (values live in GitHub secrets, §3) |

**Never crosses the environment boundary:** live Stripe keys never appear in a
local `.env`; the prod Supabase secret key never sits on the laptop beyond the
one-time bootstrap; dev builds of the extension never point at the prod
backend.

## 3. Secrets: where each value lives

Inventory = every var validated in `packages/backend/src/config/env.ts` plus
the two extension build vars. Rule: a value lives in exactly one place per
environment; the repo carries only names (`.env.example`), never values.

| Variable | local dev (`.env`) | GitHub Actions secrets | Cloud Run env vars |
|---|---|---|---|
| `SUPABASE_URL` / `SUPABASE_SECRET_KEY` / `SUPABASE_JWKS_URL` | dev values | — | prod values |
| `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` / `STRIPE_PORTAL_RETURN_URL` | test-mode values | — | live-mode values |
| `GCP_PROJECT_ID` | value | — | value |
| `GOOGLE_APPLICATION_CREDENTIALS` (file path) | path to local key file | — | **absent** — attached service account provides credentials automatically (ADC); requires prereq P3 |
| `PORT` | optional (default 3000) | — | absent (Cloud Run injects `PORT`) |
| `GCP_SA_KEY` (deployer key JSON) | — | ✔ (used only by the deploy workflow) | — |
| `SUPABASE_ACCESS_TOKEN` / `SUPABASE_DB_PASSWORD` (prod) + `SUPABASE_PROJECT_REF` variable | — | ✔ (used only by the migration step of the deploy workflow) | — |
| `WXT_BACKEND_URL` / `WXT_STRIPE_PAYMENT_LINK` | dev values in `packages/extension/.env` | ✔ prod values (used by the extension prod build) | — |

Notes:

- GitHub holds only what its robots need: deploy credentials and the two
  public-by-nature extension build values. All backend runtime secrets are set
  **once** on the Cloud Run service (console); deploys swap the image and
  preserve env vars, so CD never handles runtime secrets.
- **GitHub Environments** (named secret sets with protection rules) are gated
  by repo visibility/plan. Check Settings → Environments; if unavailable, use
  `PROD_`-prefixed repo secrets. With a manual `workflow_dispatch` trigger the
  button itself is already the approval gate, so protection rules add little
  for a solo project either way.
- Key hygiene (verified 2026-07-21): the GCP service-account key file in
  `packages/backend/` is gitignored and has never been in git history. Standing
  rule: keys never enter the repo or the Docker image.
- Upgrade path (not MVP): GCP Secret Manager for runtime secrets; Workload
  Identity Federation instead of the deployer key.

## 4. CI: target state

Triggers unchanged (push to `main`/`mvp-code-qa`, PRs to `main`). Jobs:

1. **checks** — the existing job, as is: install → build `shared` →
   typecheck ×3 → unit tests.
2. **e2e** (new) — build `shared`, build the extension, `playwright install
   chromium --with-deps`, run `pnpm --filter @say-again/extension e2e`. The
   suite is self-contained (local YouTube snapshots + fake backend on port
   3000), so the job needs **no secrets** and touches no real services.
3. **extension-build** (new) — prod-mode `pnpm --filter extension zip` with
   prod `WXT_BACKEND_URL`/`WXT_STRIPE_PAYMENT_LINK` from GitHub secrets;
   upload the zip as a workflow artifact. Serves two purposes: canary for
   prod-build breakage and the exact file Lev uploads to the store.

Hardening: add `engines` + `packageManager: "pnpm@10.x"` to the root
`package.json` (prereq P6) — today only CI pins Node 24 / pnpm 10, so local
setups can silently drift.

Deliberately deferred: linting (no linter is configured anywhere in the repo —
setting up ESLint for a Vue 3 + TS monorepo is a separate task), coverage
gates.

## 5. CD backend: Cloud Run

### 5.1 Dockerfile (design)

Multi-stage build at repo root:

- Stage 1 (build): Node 24 + pnpm via corepack; `pnpm install
  --frozen-lockfile`; build `shared`, then `backend`; produce a pruned
  production bundle (`pnpm deploy --filter backend` pattern) so workspace
  `workspace:*` links resolve without dev deps.
- Stage 2 (run): slim Node 24 image, copy the pruned bundle, `node
  dist/index.js`. No `.env`, no key files — configuration arrives as env vars.

### 5.2 One-time GCP setup — manual (Lev), agent supplies exact `gcloud` commands

1. Enable APIs: Cloud Run, Artifact Registry.
2. Create an Artifact Registry docker repository.
3. Create a **deployer** service account with roles Artifact Registry Writer,
   Cloud Run Admin, Service Account User; create a key → GitHub secret
   `GCP_SA_KEY`.
4. Create/confirm a **runtime** service account with Cloud Translation access;
   it will be attached to the Cloud Run service (this is what replaces the key
   file, §3).

### 5.3 Deploy workflow (`deploy-backend.yml`)

`workflow_dispatch` only (the manual button in the Actions tab). Steps:
apply pending DB migrations to prod (`supabase link` + `supabase db push`) →
authenticate to GCP (`google-github-actions/auth@v2` with `credentials_json`) →
`docker build` → push to Artifact Registry → `gcloud run deploy --image …`.
Migrations run FIRST so new code never meets an old schema. Env vars on the
service are preserved across deploys — CD only swaps the image.

### 5.4 Runtime configuration

Set once in the Cloud Run console from the §2/§3 matrices: min instances 0
(scale to zero — free at MVP traffic; cold starts of a few seconds accepted),
attach the runtime service account, allow unauthenticated ingress (the
extension calls it directly with its own JWT auth).

### 5.5 Prod DB migrations — automated in the deploy button

Decision revised 2026-07-22 (Lev: recurring delivery must be one button, no
manual SQL steps). Migrations follow the official Supabase multi-environment
flow (docs: Deployment → Managing Environments):

- Migration files live in `supabase/migrations/<timestamp>_<name>.sql`.
  The set was completed during the 2026-07-23 audit: the repo had only
  001/002/005, but the dev DB's migration history also contained
  003_videos_cards, 003b_cards_fk_index and 004_merge_profile_settings —
  applied via MCP but never committed. They were recovered verbatim from
  `supabase_migrations.schema_migrations` (without them the first prod
  deploy would have created half the schema and then crashed on the
  cards-cascade migration). File timestamps now equal the dev history
  versions (except 001, which predates history tracking), and 001 now
  enables RLS explicitly instead of relying on the platform's ensure_rls
  event trigger.
- The deploy workflow runs `supabase link --project-ref <prod>` +
  `supabase db push` **before** building/deploying the image: one button
  ships schema + code, and new code never meets an old schema. `db push`
  applies only migrations the prod DB hasn't seen yet (tracked in the
  project's migration history table), so pressing the button with no new
  migrations is a no-op for the DB — including the very first press, which
  bootstraps the empty prod DB with all three files.
- Per release rule collapses to: merge the migration file, press the button.
- Caveat: if we ever point the CLI at dev, first mark 001 as applied
  (`supabase migration repair --status applied 20260601000000`) — it is the
  only file absent from the dev history; all other filenames already match.

## 6. CD extension: Chrome Web Store

1. **Prerequisite — T-32 fix (P1):** `wxt.config.ts` hardcodes
   `host_permissions: ['*://*.youtube.com/*', 'http://localhost:3000/*']`.
   Switch to the `manifest: () => ({…})` function form deriving the backend
   origin from `WXT_BACKEND_URL`, otherwise the prod build silently cannot
   reach the prod backend (no CORS error, just dead fetches).
2. **Build:** the CI `extension-build` artifact (§4) is the uploadable zip.
3. **One-time CWS registration — manual (Lev):** developer account ($5
   one-time), then the first listing: name, description, icons, screenshots,
   category, and a **privacy policy URL** — required for extensions requesting
   `storage`/`identity`. DONE (2026-07-24): initial policy live at
   `https://levafedorov.github.io/say-again-privacy-policy/` (repo
   `say-again-privacy-policy`, GitHub Pages, HTTPS 200); Lev does a final
   content pass before submission. First review takes days.
4. **Versioning:** bump the extension `version` (currently `0.0.1`) before
   every zip intended for the store; patch bump per upload is enough.
5. **Post-publish loop closure:** the published extension gets its permanent
   **prod extension ID** → add `https://<prod-id>.chromiumapp.org/` to the
   Google OAuth client and the prod Supabase redirect allow-list → verify
   Google sign-in end to end. Until this step, prod OAuth cannot work.
6. Later (out of scope): automated store upload via the CWS API from CI.

## 7. Prerequisite code changes (work items — not done by this document)

- **P1** — T-32: derive `host_permissions` from `WXT_BACKEND_URL`
  (`packages/extension/wxt.config.ts`).
- **P2** — add `packages/backend/.env.example` (names + comments only; the
  extension already has one).
- **P3** — make `GOOGLE_APPLICATION_CREDENTIALS` optional in
  `packages/backend/src/config/env.ts`: when unset, Google client libraries
  fall back to ADC (the Cloud Run attached service account). Local dev keeps
  the file path.
- **P4** — add a `GET /health` endpoint to the backend (none exists today);
  needed for deploy smoke tests.
- **P5** — drop unused `SUPABASE_PUBLISHABLE_KEY` from `packages/backend/.env`.
- **P6** — root `package.json`: `engines.node`, `packageManager`.

## 8. Rollout order

Each step labeled **agent** (executable by the coding agent) or **manual
(Lev)** (external dashboards, payments, accounts).

1. Prereq code changes P1–P6 — **agent**.
2. CI hardening: `e2e` job + `extension-build` artifact job — **agent**.
3. Prod Supabase project: create + one-time auth settings (email templates
   with `{{ .Token }}`, redirect list, Google OAuth, **Resend SMTP** — needs a
   verified sending domain in Resend, mirroring the dev project) — **manual
   (Lev)**, agent supplies exact settings. Schema arrives via the deploy button
   (§5.5), not by hand; Lev additionally creates the CLI access token and
   stores it + the DB password + project ref in GitHub (phase 4 alongside GCP
   secrets).
4. One-time GCP setup (§5.2) — **manual (Lev)**, agent supplies commands.
5. Dockerfile + local `docker build` / `docker run` smoke test — **agent**.
6. `deploy-backend.yml` — **agent** writes; Lev sets Cloud Run env vars and
   presses the button — **manual (Lev)**.
7. Stripe live mode: live keys, live Payment Link, webhook endpoint → Cloud
   Run URL, portal config — **manual (Lev)**.
8. Extension prod zip from CI; CWS registration + first submission — **manual
   (Lev)**.
9. Post-publish: prod extension ID → OAuth/redirect updates → full prod pass —
   mixed.
10. Deferred backlog: lint, Workload Identity Federation, Secret Manager,
    CWS publish automation. (Custom SMTP is NOT deferred — Resend is a launch
    requirement, configured in phase 3; the built-in Supabase sender caps at a
    few emails/hour and would block real signups.)

## 9. Verification per phase

- **Phase 2:** CI green including e2e; the zip artifact downloads and loads
  via `chrome://extensions` → "Load unpacked"/drag-and-drop.
- **Phase 3:** a test signup email arrives with an OTP code (tables appear
  later — the first deploy-button press applies the migrations, phase 6).
- **Phase 5:** `docker run` locally with dev env vars + `curl
  localhost:3000/health` → 200.
- **Phase 6:** deploy-button run green including the migration step (all three
  tables now visible in the prod Supabase dashboard);
  `curl https://<cloud-run-url>/health` → 200; a translate call
  through the deployed backend succeeds (proves ADC/Translate access).
- **Phase 7:** Stripe dashboard "send test event" to the prod webhook → 2xx;
  portal open/close round-trip returns to `https://www.youtube.com`.
- **Phases 8–9:** install the store build; full user journey against prod:
  sign in (email + Google) → capture → translate → pay (smallest live charge,
  then refund) → manage subscription → cancel → limit returns to 100.

## 10. AI-agent automation beyond CI/CD

Added 2026-07-22. Visual companion: `cicd-ai-automation-map.drawio` (same
folder). Pipelines cover the repeating code path; the remaining
"manual (Lev)" steps split into *authority* (accounts, money, consent — always
Lev) and *hands* (clicking dashboards) — and the hands part is automatable by
the coding agent, because every dashboard involved has an API and the agent
already has the tooling for them. Ground rules: live-service actions run only
on Lev's explicit go-ahead in-session; keys live in vaults (GitHub secrets,
local gcloud auth), never in chat; no irreversible deletions; money and
terms-of-service acceptance stay human.

**Bootstrap (one-time), agent-executed after Lev grants access:**
- GCP phase-4 setup via `gcloud` CLI after a single `gcloud auth login` by
  Lev (enable APIs, Artifact Registry, service accounts, roles).
- Supabase auth configuration (email templates with `{{ .Token }}`, redirect
  allow-list) via the Management API using the same access token created for
  migrations; Lev only creates the project and reviews the result.
- Stripe live storefront as an idempotent script via the Stripe API with a
  **restricted** live key: product, price, Payment Link, webhook endpoint →
  Cloud Run URL, portal configuration. Reproducible in test mode 1:1.
- Privacy policy page authored by the agent, hosted on GitHub Pages.
- Chrome Web Store zip upload + publish via the CWS API (after Lev's one-time
  registration); listing texts/screenshots remain Lev-approved.

**Recurring, agent-operated:**
- Post-deploy verification beyond `/health`: real scenarios against prod
  (translate, sign-in, webhook test event) + log sweep (Cloud Run via gcloud,
  Supabase via MCP `get_logs`/`get_advisors`) for new error patterns.
- Scheduled routines (weekly): Supabase security/performance advisors, failed
  Stripe webhook deliveries, dependency updates — delivered as a report.
- Release captain: bump extension version, changelog from commits, attach the
  CI zip, draft the store listing update — from a single "prepare release".

Not delegated, ever: card/payments, ToS acceptance, store review timing,
destructive operations without a rollback path.
