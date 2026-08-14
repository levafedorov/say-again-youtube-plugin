# Delivery Rules — SayAgain

**Updated:** 2026-08-12

Third rulebook, alongside `DEV_RULES.md` (how work is planned, branched and merged)
and `DOC_RULES.md` (how it is written down). This one governs what happens **after**
a merge: how code is verified (CI), how the backend and the extension reach real
users (CD), and how the dev and prod environments stay separate.

It is both a design record and a runbook — the operational half is §§5–9, and the
human-only steps are marked **manual (Lev)** throughout.

Visual companions in `docs/delivery/` (styled for the dark drawio theme):
`delivery-map.drawio` (every process and where things end up) and
`ai-automation-map.drawio` (§10). Related IDs elsewhere: DD-27 (review relay),
T-65 (review audio depends on the relay), `dd.md` §5.5 (env-var contract).

**Status (2026-07-30; store state refreshed 2026-08-08): the §8 rollout is finished
— all eleven steps.** Prod exists and answers: `https://api.say-again.app/health`
returns 200 and a real translation round-trips through it; **the published build is
`1.1.0` and the listing is PUBLIC and searchable as of 2026-08-08** — the first
build, `1.0.1`, was published unlisted on purpose and that period is over;
both sign-in paths are verified against prod; Stripe is live and has taken a real
charge. **One entry in the debt register is still resting on the unlisted state that
has ended — DW-72: the prod database has no backups, and the free tier takes none.
Read it and act on it in the next quiet week.** It being the only one left makes it
easier to forget, not harder, which is why it is still named here. *(This line named
two until 2026-08-09. The other, DW-99 — `/translate` billable by any web page — was
fixed in the batch `translate-cost-and-hydration` and is in `deferred-work.md`'s
**Resolved** section; it is closed, not dropped.)* Nothing in §8 is outstanding. **Defects found in production from here on go
through the batch process (`DEV_RULES.md` §13) — they are not added back into that
table**, which is a record of a finished bootstrap, not a live to-do list.
Sentences below written in the future tense about prod are older than this line —
trust §8's state column.

Decisions fixed by Lev: backend prod host = **Google Cloud Run** (2026-07-21);
**two environments** (2026-07-21); prod deploys fire from a **manual button**
(`workflow_dispatch`, 2026-07-21); recurring delivery must be **one button**, with
no manual steps in service dashboards (2026-07-22); prod hosting region =
**Frankfurt** (2026-07-27); the backend's public address is our own domain
**`api.say-again.app`**, registered at Cloudflare (2026-07-27, §2.1).

---

## 1. Big picture

```
laptop ── git push ──> GitHub Actions CI
                       typecheck · unit tests · script tests · e2e
                       + a prod build as a canary — it publishes nothing
                                │ green
                                ▼
                   two manual buttons (workflow_dispatch)
                     │                            │
                     ▼                            ▼
        (a) deploy-backend                (b) release-extension
            migrations ──> prod DB            builds the zip
            Docker image ──> Cloud Run        ──> puts it in the store DRAFT
            (~minutes, ours)                      │
                                                  ▼
                                          Lev presses Submit for Review
                                          ──> review (days) ──> users
```

**Where the automation stops is a decision, not a gap.** A store item has one
draft holding the package *and* the listing, and Submit sends both — so an
automatic submission would post whatever state the listing happens to be in. The
full reasoning is §6.6.

Terms used throughout:

- **CI** (continuous integration) — a robot on GitHub that runs all checks on
  every push and pull request (`.github/workflows/ci.yml`). It never touches prod
  and needs no production secrets.
- **CD** (continuous delivery) — a robot that ships verified code
  (`.github/workflows/deploy-backend.yml`): applies pending DB migrations, builds
  the backend container, deploys it to Cloud Run. Triggered manually, never
  automatically.

The pipeline produces two artifacts: a **verified commit** (CI green) and a
**backend container image** (deployed to Cloud Run). The extension zip is not a
pipeline artifact — it is built by the same button that uploads it, and **no
downloadable zip is left anywhere**, which is the point of §4: two zips in the
world means the wrong one is the easy one to find.

**One asymmetry worth naming up front:** the backend is delivered by us and is
live within minutes; the extension is delivered by Google and takes days of store
review. So a change spanning both must be **backward-compatible in the backend
first** — deploy the backend, let it serve the old and the new extension at the
same time, and only then submit the extension. There is no way to make the two
land together.

## 2. Environment model: dev vs prod

Two fully separate environments. "Dev" is exactly what exists today — nothing
about the current workflow changes. "Prod" is a second, parallel set of the same
services with its own keys and addresses.

| Plane | dev (today) | prod (new) |
|---|---|---|
| Supabase project | current free project | **new second free project** (the free tier allows two) |
| Hosting region | existing dev region | **Frankfurt** — Supabase `eu-central-1`, Cloud Run `europe-west3` (same city). Single-region by design (the free tier has no read replicas); co-locating backend and DB keeps the frequent server↔DB hop inside one city, which matters more than the user↔backend hop because one user action can cost several DB round-trips. Fixed at Supabase project creation — changing it later means migrating to a new project. |
| Supabase DB schema | applied by hand, historically (§5.5) | `supabase db push` inside the deploy button (§5.5) |
| Auth emails | Supabase Auth → **Resend** (custom SMTP, set in the dev project's dashboard) | Supabase Auth → Resend on the prod project, sending from **`say-again.app`** — verified in Resend 2026-07-27, region `eu-west-1`; its SPF, DKIM and DMARC records live in the Cloudflare zone (§2.1). A verified domain is required because the shared `resend.dev` address only mails your own account. SMTP config lives per-project in the Supabase dashboard, not in the repo or the pipeline. |
| Auth redirect URLs / Google OAuth | dev extension ID: `https://<dev-id>.chromiumapp.org/` | prod extension ID — **known only after the first store publish** (§6.5); the Google OAuth client must list both |
| Stripe mode | test mode: test keys, test Payment Link, `stripe listen` forwards webhooks to localhost | **live mode**: live keys, live Payment Link, dashboard webhook endpoint → Cloud Run URL; its own `STRIPE_WEBHOOK_SECRET` |
| Stripe portal return | test-mode portal config | live-mode portal config; `STRIPE_PORTAL_RETURN_URL=https://www.youtube.com` (Story 4.3) |
| GCP (Translate) | one GCP project, key file on the laptop | **same GCP project** — deliberate MVP simplification (one project for Translate + Cloud Run); auth via the attached service account, no key file (§3) |
| Backend | `localhost:3000` (`pnpm dev:backend`) | **`https://api.say-again.app`** — our own domain in front of the Cloud Run service (§2.1) |
| **Review player relay** (DD-27) | `localhost` cannot be framed from `youtube.com`, so manual testing needs a **tunnel**: `pnpm --filter @say-again/backend relay:only` + `cloudflared tunnel --url http://localhost:4700`, then build with `WXT_REVIEW_RELAY_URL=https://<tunnel>/review-player.html` | **no tunnel** — the backend serves the relay itself at `https://api.say-again.app/review-player.html`, which is already https and already public. `WXT_REVIEW_RELAY_URL` stays **unset** in prod and defaults to `${WXT_BACKEND_URL}/review-player.html`. |
| Extension build | `WXT_BACKEND_URL=http://localhost:3000`, test payment link | `WXT_BACKEND_URL=https://api.say-again.app`, live payment link (values live in GitHub secrets, §3) |

**Never crosses the environment boundary:** live Stripe keys never appear in a
local `.env`; the prod Supabase secret key never sits on the laptop beyond the
one-time bootstrap; dev builds of the extension never point at the prod backend.

**User data never crosses it either.** The two Supabase projects share no rows.
Deploying to prod migrates *schema*, never data — see §5.5.

### 2.1 The backend's public address is our own domain

The extension is delivered by Google and updated in days, so **every address baked
into a published build is frozen for a store-review cycle**: `WXT_BACKEND_URL`, the
`host_permissions` origin derived from it (§6.1), and the review-relay URL a
YouTube page frames (DD-27). Shipping the raw Cloud Run hostname would weld the
store build to one provider, one region and one service name — a re-created
service, a region move or a provider change would each cost a new submission and
another review wait. `api.say-again.app` is the indirection that removes all
three: re-pointing it takes a minute and never touches the store.

Secondary benefit, worth naming because a human reads it: the store reviewer sees
the permission list, and `api.say-again.app` reads as the extension's own backend
where `say-again-backend-<hash>.europe-west3.run.app` reads as a stranger's server.

**How it is wired, and why not the Google way.** Cloud Run's built-in domain
mapping does not cover `europe-west3` (supported list: `asia-east1`,
`asia-northeast1`, `asia-southeast1`, `europe-north1`, `europe-west1`,
`europe-west4`, `us-central1`, `us-east1`, `us-east4`, `us-west1`), and Google's
documented alternative is a global external Application Load Balancer — a paid,
always-on resource (~$18–25/mo) for what amounts to one hostname rewrite. The
domain is registered at **Cloudflare** (chosen over Namecheap for a usable DNS
API: the agent writes records itself instead of dictating them, §10), so
Cloudflare fronts the hostname instead — free, one-time, and invisible to the
deploy button. The Cloud Run service keeps its `run.app` URL and
`deploy-backend.yml` is unchanged; its smoke test deliberately keeps hitting the
service directly, which is the right layer to test at that point in the pipeline.

**The mechanism, established by trying it 2026-07-28.** A plain proxied `CNAME`
is NOT enough: Cloud Run routes by the request's Host header, so a request
arriving as `api.say-again.app` reaches Google and comes back **404 from the
Google frontend** — TLS fine, DNS fine, wrong host. The obvious fix, a Cloudflare
**Origin Rule** rewriting the Host header, is a **paid** feature. What works on
the free plan is a three-line **Worker** (`say-again-api`) that rewrites the URL's
hostname and refetches:

```js
const ORIGIN = '<service>-<hash>-ey.a.run.app'
export default {
  async fetch(request) {
    const url = new URL(request.url)
    url.hostname = ORIGIN
    return fetch(new Request(url, request))
  },
}
```

bound to `api.say-again.app` via **Workers → Domains → Add Domain**, entering only
the subdomain part (`api`) — an empty field silently claims the **root** domain,
which must stay free for the product page Stripe's activation review needs.
Adding the domain this way makes Cloudflare create the placeholder record
(`AAAA api.say-again.app → 100::`, proxied) and issue the certificate itself; no
manual DNS record is needed, and one added by hand only gets in the way.

**Consequence to remember:** the Cloud Run hostname is now hardcoded in two
places — the Worker and nothing else. Re-creating the service (new hash) means
editing the Worker. That is still cheaper than a store review cycle, which is the
whole point of §2.1, but it is not zero.

#### 2.1.1 The Worker also mints the client identity the backend throttles on (DD-40)

The rate limiter used to key its counters on `X-Forwarded-For`, which the caller
writes. Cloudflare **appends** to that header rather than replacing it, and the
Worker above copies inbound headers verbatim, so the first entry — the one the
limiter read — was whatever the caller typed. Rotating one string per request made
every request a new client, and every policy in the service stopped binding: the
two six-digit-code routes, sign-in, password reset, and the paid `/translate`.

**The Worker is the fix's edge half**, and it does two things. It sets a private
header from `CF-Connecting-IP`, which Cloudflare's own network populates and which
— the part that actually matters — it **deletes any inbound copy of first**. And it
proves the request came through us at all, by carrying a **shared secret** the
backend checks before it believes the first header. Without that second half the
fix relocates the hole rather than closing it: the Cloud Run `run.app` URL is
publicly reachable, no Worker sits on that path to delete anything, and a caller
who points at it and mints their own `x-sa-client-ip` per request is throttled
exactly as little as before (review finding, 2026-08-12 — see `DD-40`).

```js
const ORIGIN = '<service>-<hash>-ey.a.run.app'
// Must match TRUSTED_CLIENT_IP_HEADER on the Cloud Run service, exactly.
const CLIENT_IP_HEADER = 'x-sa-client-ip'
// Fixed name, secret VALUE. Must equal EDGE_SHARED_SECRET on the service.
const EDGE_KEY_HEADER = 'x-sa-edge-key'
const EDGE_SECRET = '<paste the same value as EDGE_SHARED_SECRET>'

export default {
  async fetch(request) {
    const url = new URL(request.url)
    url.hostname = ORIGIN
    // A Request must be passed as the SECOND ARGUMENT to carry the method and the
    // body across. `new Request(url, { ...request, headers })` looks equivalent and
    // is not: a Request's properties live on its prototype, so the spread copies
    // NOTHING — every POST would arrive at Cloud Run as a bodiless GET, and sign-in,
    // sign-up, translation, card saves and the Stripe webhook would all fail at once
    // while `/health` stayed green. Measured on Node 24: `Object.keys({...request})`
    // is `[]`. This exact mistake shipped into this document on 2026-08-12 and was
    // caught in review before anybody pasted it.
    const proxied = new Request(url, request)
    // Order is load-bearing: DELETE anything the caller supplied, THEN set ours.
    proxied.headers.delete(CLIENT_IP_HEADER)
    proxied.headers.delete(EDGE_KEY_HEADER)
    const clientIp = request.headers.get('CF-Connecting-IP')
    if (clientIp) proxied.headers.set(CLIENT_IP_HEADER, clientIp)
    proxied.headers.set(EDGE_KEY_HEADER, EDGE_SECRET)
    return fetch(proxied)
  },
}
```

If `CF-Connecting-IP` is somehow absent, the Worker sets **nothing** rather than
setting a placeholder — the backend's "configured but absent" rule is the honest
answer to that case, and a placeholder would be a forged identity we minted
ourselves.

**The secret is a real secret**: generate it once (`openssl rand -hex 32`), paste
the same value into the Worker and into `EDGE_SHARED_SECRET`. **Rotating it costs a
window**, and that is a deliberate simplification: the backend holds one secret, not
a list, so between changing it in one place and the other every request looks like
an edge bypass and shares the `direct` bucket. The window is however long the two
edits take. Rotate at a quiet hour; if that ever becomes unacceptable, accepting two
values during an overlap is the change to make, and it is not made now because a
rotation is not expected to be routine.

**Deploy order — three steps, and the reverse order is an outage.**

| # | Step | What is true after it | What is broken |
|---|---|---|---|
| 1 | Deploy the backend that reads the two variables, **leaving both unset** | Behaviour is byte-for-byte today's: the limiter still reads `X-Forwarded-For` | Nothing new. Today's vulnerability, unchanged |
| 2 | Paste the Worker above into the Cloudflare dashboard, with `EDGE_SECRET` filled in | Every request through `api.say-again.app` carries `x-sa-client-ip` and `x-sa-edge-key`; the backend still ignores both | Nothing — **if the Worker is correct.** Prove it with the one request below before moving on |
| 3 | Set **both** `TRUSTED_CLIENT_IP_HEADER=x-sa-client-ip` **and** `EDGE_SHARED_SECRET=<the same value>` on the Cloud Run service, in one revision | The fix is live | Nothing, if step 2 really landed |

**Prove step 2 before step 3, with one request.** The Worker rewrites every request
in the product, so a mistake in it is total rather than partial — and the specific
mistake this document shipped on 2026-08-12 turned every `POST` into a bodiless
`GET`, which leaves `/health` green and breaks sign-in, sign-up, translation, card
saves and the Stripe webhook simultaneously. Send one real `POST` through the edge:

```
curl -i -X POST https://api.say-again.app/auth/password-reset \
  -H 'content-type: application/json' -d '{"email":"throwaway@example.com"}'
```

`200` or `429` means the Worker is proxying the method and the body. **`404` or
`405` means it is not** — the request arrived as a `GET`, and the Worker must be
fixed before step 3, not after.

**Never do step 3 before step 2**, and never set one of the two variables without
the other — a half-configured service **refuses to start**, deliberately, and that
is the design (DD-40 rule 1), not a bug. With both variables set and the Worker not
sending the headers, *every* real request looks like a caller that bypassed the
edge, so they all share one counter and the whole user base is throttled: sign-in
dies at ten attempts per fifteen minutes for everybody.

**The rollback is step 3 in reverse — and BOTH variables must be cleared in the
SAME revision.** This is the part to read before you need it, at 3am, because
getting it half right fails in a way that looks like the rollback did not work:

- Clear **both** fields, then deploy. Behaviour returns to what it was before this
  batch, in one revision. That reversibility is the reason the switch is
  configuration and not code.
- Clear **one** of them and deploy, and the new revision **will not start** — the
  service refuses a half-configured pair on purpose. Cloud Run does not route
  traffic to a revision that failed to boot, so the **broken old revision keeps
  serving** and the outage continues. From the console it looks as though the
  rollback changed nothing; what it actually did was fail to deploy. The cure is to
  clear the second variable and deploy again.

That failure mode is safe rather than catastrophic — the previous revision keeps
answering, so nothing new breaks — but it costs minutes of believing the rollback
did not help, which is exactly the wrong thing to be uncertain about mid-incident.

**Verify it after step 3, by hand, once — and it takes TWO observations, not one.**
The claim is behavioural, so check it behaviourally; but a single observation cannot
tell success apart from the exact outage named above, because both produce the same
`429` (review finding, 2026-08-12).

1. **The forgery is discarded.** Send six `POST /auth/password-reset` to
   `https://api.say-again.app` with six *different* forged `CF-Connecting-IP` values
   and a throwaway address in the body. The policy is 5 per hour, so the **sixth
   must answer `429 rate_limited`**. If it answers `200`, a forged
   `CF-Connecting-IP` is reaching the Worker intact — clear both variables
   immediately and re-open DD-40. Cloudflare's documentation says the header carries
   the client IP inbound, but nowhere says a client-supplied value is overwritten,
   which is why this is a check and not a citation.
2. **Genuinely different callers are still separated.** Immediately afterwards, send
   **one** identical request from a different real network — a phone on mobile data,
   with wifi off. It **must answer `200`**. If it answers `429`, the header is not
   arriving at all: every user in the product is sharing one counter right now.
   Clear both variables immediately.

Observation 1 alone is satisfied by the outage as well as by success. Both, together,
are not.

**What this does and does not do.** With the shared secret in place, a caller who
points at the Cloud Run `run.app` URL directly cannot mint identities: they carry no
valid `x-sa-edge-key`, so whatever they put in `x-sa-client-ip` is ignored and they
all land in the single `direct` bucket — throttled as one caller. That is the
difference between closing the hole and moving it, and it is why the secret exists.
What remains open is narrower and is `DW-7`'s remainder: everyone behind one NAT
shares a counter, an IPv6 /64 holder has 2^64 addresses and defeats a per-address
throttle without forging anything, and the `run.app` URL is still reachable at all —
closing *that* is an ingress question, not a limiter one.

**Ordering constraint:** the domain must resolve to the deployed service **before**
the first store submission (§8 step 10). Afterwards, changing the address costs a
review cycle.

## 3. Secrets: where each value lives

Inventory = every var validated in `packages/backend/src/config/env.ts` plus the
extension build vars. Rule: a value lives in exactly one place per environment;
the repo carries only names (`.env.example`), never values.

| Variable | local dev (`.env`) | GitHub Actions secrets | Cloud Run env vars |
|---|---|---|---|
| `SUPABASE_URL` / `SUPABASE_SECRET_KEY` / `SUPABASE_JWKS_URL` | dev values | — | prod values. **`SUPABASE_JWKS_URL` must keep the `/.well-known/jwks.json` ending** — the issuer verified on every request is derived from it by stripping exactly that suffix, so a differently-shaped URL silently stops the issuer being checked (`dd.md` §5.5). **Rotating the signing key: read the note under this table first.** |
| `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` / `STRIPE_PORTAL_RETURN_URL` | test-mode values | — | **live-mode values since 2026-07-29** (§8 step 11). The webhook secret is the one minted for the live endpoint `https://api.say-again.app/webhooks/stripe` — a test-mode secret against a live endpoint fails signature verification, silently, on every event. |
| `GCP_PROJECT_ID` | value | — | value |
| `TRANSLATE_DAILY_CHAR_BUDGET` (DD-36) | **optional** — unset is the normal local state and means `20000`; set it low to watch the refusal path by hand | — | **optional, and unset is a valid production state**, on the `POSTHOG_*` precedent: absent means the in-code default of `20000` characters per UTC day, which is what the service ships with. Set it on the service by hand only to move the number — the deploy passes no `--set-env-vars`, so a value set once survives every later deploy. **`0` is the kill switch**: the vendor is never called, every translation degrades to the pending path, and no code has to ship to pull it. |
| `GOOGLE_APPLICATION_CREDENTIALS` (file path) | path to the local key file | — | **absent** — the attached service account supplies credentials automatically (ADC, prereq P3) |
| `TRUSTED_CLIENT_IP_HEADER` (DD-40) | **leave unset** — unset is the required local state; set, every local request would look like an edge bypass and share one counter | — | **`x-sa-client-ip`, and it must equal the header the Worker sets** (§2.1.1). Set it **only after** the Worker is live; setting it first throttles the entire user base into one bucket. Unsetting it is the rollback, and takes one revision |
| `EDGE_SHARED_SECRET` (DD-40) | **leave unset** — it is meaningless without the header above, and setting one without the other stops the service starting, deliberately | — | The value pasted into the Worker as `EDGE_SECRET` (§2.1.1), generated once with `openssl rand -hex 32`. **Set in the same revision as the header above.** It is what stops a caller reaching the `run.app` URL directly and minting their own client identity, so it is a secret in the ordinary sense: it goes in the deploy's secret store, never in the repository |
| `PORT` | optional (default 3000) | — | absent (Cloud Run injects `PORT`) |
| `GCP_WIF_PROVIDER` / `GCP_DEPLOYER_SA` / `CLOUD_RUN_RUNTIME_SA` | — | ✔ as **variables**, not secrets — WIF creates no credential (§5.2) | — |
| `SUPABASE_ACCESS_TOKEN` / `SUPABASE_DB_PASSWORD` (prod), plus the `SUPABASE_PROJECT_REF` **variable** | — | ✔ (migration step of the deploy workflow only) | — |
| `WXT_BACKEND_URL` / `WXT_STRIPE_PAYMENT_LINK` | dev values in `packages/extension/.env` | — **nothing.** The `PROD_`-prefixed secrets these used to name became unused on 2026-08-04 (§4) and can be deleted from the repository settings | — |
| ↳ the prod values actually shipped | — | — | **`scripts/build-release.mjs`** — constants in the file, the single definition site for both the local build and CI (§6) |
| `CWS_CLIENT_ID` / `CWS_CLIENT_SECRET` / `CWS_REFRESH_TOKEN` / `CWS_ITEM_ID` | — | ✔ as **secrets** (the release workflow only, §6.6) | — |
| `CWS_PUBLISHER_ID` | — | optional, and **as a variable, not a secret** — the workflow reads `vars.`, so a secret of that name is ignored in silence. Unset means `me`, i.e. the owner of the token | — |
| `WXT_REVIEW_RELAY_URL` | only when tunnelling for manual review testing | — (unset) | — (unset; defaults to the backend origin) |
| `POSTHOG_API_KEY` / `POSTHOG_HOST` (DD-32) | **optional** — unset is the normal local state; set them only to send real events from a laptop | — | **set once by hand on the service** (§8 step 12), like every other runtime secret |
| `POSTHOG_ENVIRONMENT` (DD-32, AC-109) | leave unset — absent means `dev`, which is what a laptop should be | — | **`prod`, and it must actually be set.** Absent, the production service stamps every event `dev` and the production dashboards read zero. That is the loud failure the default is chosen for, not a safe one — see §8 step 12 |

> **Before you rotate the JWT signing key in the Supabase dashboard — read this.**
> The backend pins the algorithms it will accept: `ACCEPTED_JWT_ALGORITHMS = ['ES256','RS256']`
> in `packages/backend/src/http/middleware/require-auth.ts`. Both projects carry an `ES256`
> key today, so promoting a standby key of the **same type** is safe and needs nothing here.
> **Promoting a key of a different type is not.** Supabase lists `Ed25519` as coming soon, and
> the dashboard makes the switch a two-click action that looks purely operational. The moment
> such a key becomes current, every token the project issues carries an `alg` this list
> rejects — and the client turns that into an **involuntary sign-out for every user, repeating
> each time they sign back in**: a 401 triggers a refresh, the refresh succeeds because
> Supabase is healthy, the retry takes a second 401, and the extension concludes the session
> is dead. Widen the list and deploy the backend **in the same change as the rotation**, never
> after it. This warning lives here because the person doing the rotation opens this file and
> the Supabase dashboard — not a middleware file in the backend (T-38).

Notes:

- GitHub holds only what its robots need: deploy credentials and the two
  public-by-nature extension build values. All backend runtime secrets are set
  **once** on the Cloud Run service; deploys swap the image and preserve env
  vars, so CD never handles runtime secrets.
- **The two PostHog values follow that rule exactly and need no workflow
  change — verified against `deploy-backend.yml`, not assumed.** The workflow
  passes `--image`, `--region`, `--project`, `--service-account` and
  `--allow-unauthenticated` and **no `--set-env-vars` at all** (its own comment
  says so: "this workflow deliberately sets NO env vars"), so a value added to
  the service by hand is preserved across every future deploy and GitHub never
  sees it. **Nothing about the analytics feature touches CI or CD.** The
  extension side needs no build variable either — it already knows
  `WXT_BACKEND_URL` and posts to our own origin, which is the point of routing
  events through our backend (DD-32).
- **Why the two extension values sit in a committed file and not in a vault.**
  When this was decided the store zip was not built in CI at all — a human built
  it (§6) — so "the prod values live in GitHub secrets" described a build that
  never happened; in practice they lived in one person's shell history, which is
  unreviewable, unbackupable and silently wrong the first time a variable is
  forgotten. **CI builds the zip again as of 2026-08-04, and the decision holds
  for a second reason rather than being overtaken:** because the values are
  constants in the script, the laptop build and the CI build are the same build.
  Had they been secrets, the two would have had separate definition sites and
  could drift — which is the exact failure the `PROD_`-prefixed secrets were
  already producing (§4). Both are public by
  nature: the backend URL is printed in the extension's `host_permissions` for
  every user and reviewer to read, and the Payment Link is a page Stripe means to
  be opened in a browser. Neither is a credential — the webhook and
  `client_reference_id` do the trust work — so writing them down costs nothing and
  buys a reviewable, verifiable build. Genuine secrets stay where they are: the
  extension never sees a Stripe or Supabase key at all.
- **GitHub Environments** (named secret sets with protection rules) are gated by
  repo visibility and plan. If unavailable, use `PROD_`-prefixed repo secrets.
  With a manual `workflow_dispatch` trigger the button is already the approval
  gate, so protection rules add little for a solo project either way.
- Key hygiene (verified 2026-07-21): the GCP service-account key file under
  `packages/backend/` is gitignored and has never been in git history. Standing
  rule: keys never enter the repo or the Docker image — `.dockerignore` enforces
  the second half.
- Upgrade path (not MVP): GCP Secret Manager for runtime secrets. *(Workload
  Identity Federation was on this list and is not any more — it shipped
  2026-07-28 and is how the deploy authenticates today, §5.2. There is no
  deployer key to keep out of the repo.)*

## 4. CI

Triggers: push to `main`, pull requests to `main`. **Four jobs** *(the fourth added
2026-08-05 with the Firefox build target — see §6.7)*:

1. **ci** — install → build `shared` → typecheck ×3 → unit tests (2155 as of
   2026-08-11: 40 shared + 562 backend + 1553 extension) → `pnpm test:scripts`.
   **The extension figure is the one to distrust, and not because it drifts.** It is
   1553 only when both build targets and both archives exist; in *this* job nothing but
   `shared` is built, so three acceptance suites (`browser-floor`, `build-targets`,
   `store-icon`) find no fresh `.output/`, decline to inspect it, and skip — 26 of the
   1553 do not run here at all. That is deliberate and correct: no build is no evidence,
   and no evidence must not read as a pass. They are revived two jobs down, in
   `extension-build`, which builds both targets and then refuses a skip (see §4 there).
   So this line's number is the suite's **size**, not this job's **coverage** — those are
   different quantities, and reading the first as the second is exactly the mistake the
   parenthesis below warns about in its other form (`DW-154`).
   *(Take that figure from a run, never from this line — it was left saying "816 as of
   2026-07-27" until 2026-08-10, by which point it was wrong by a factor of two and half of it
   was the extension count alone. A decorative number that is visibly stale teaches a reader
   the whole document is, which is expensive for the parts that are not decorative.)*

   > **That last step exists because `pnpm -r test` never reached `scripts/`**
   > (found 2026-08-04). `pnpm-workspace.yaml` lists only `packages/*`, so a
   > recursive run walks the three packages and nothing else — and `scripts/`
   > had held `guard-git.test.mjs` and `journal-local-ids.test.mjs` for some time
   > without either ever executing in CI. They were not failing; they were not
   > running, which looks identical in a green log. The step uses Node's built-in
   > runner — `node --test "scripts/**/*.test.mjs"` — so it needs no dependency
   > and no config. **The glob, not the directory name:** `node --test scripts/`
   > tries to execute the folder itself as a test file and exits red having run
   > nothing, which reads exactly like a broken suite. A test in the tree asserts
   > the glob form for this reason (`scripts/cws-upload.test.mjs`).
2. **e2e** — `playwright install chromium --with-deps`, then
   `pnpm --filter extension e2e:build`. The suite drives the **built extension**
   in real Chromium against local YouTube snapshots and a fake backend on
   **:3100**, so it needs no secrets and touches no real service. The
   `:3100` / `.output/chrome-mv3-e2e` split is what lets the e2e stack and a
   developer's dev stack (`:3000` / `.output/chrome-mv3`) run at the same time.

   > **CI is unaffected by the occupancy rule** (DD-37, added 2026-08-10), and that
   > is worth stating rather than assuming. `e2e:build` now runs through one
   > launcher (`e2e/run.mjs`) that gives each **worktree** its own port and takes an
   > exclusive lock, so two runs on one developer's machine refuse each other by
   > name instead of silently sharing a fake backend. A CI runner is a fresh clone —
   > a *primary* worktree with nothing else on the box — so it keeps `:3100`, takes
   > an uncontested lock, and the job's command does not change. What CI gains is
   > that exit code 1 now means a real result about the code — the suite failed, or
   > the build did — and nothing else. Occupancy has codes of its own: exit 2 (busy)
   > and exit 3 (the port is held with no live lock) are separate, and either one in
   > a CI log would mean a leaked process on the runner, not a product regression.
3. **extension-build** — runs `pnpm release:extension`, the same single command
   that produces the real store zip (§6), then **`zip:firefox`**, then
   **`pnpm --filter @say-again/extension test`** — which in this job is **not
   allowed to skip** the built-bundle assertions — and **uploads no artifact at
   all**. Purpose: a canary for prod-build breakage, and since 2026-08-04 a canary
   for the checks that matter rather than the only one that never mattered — and
   since 2026-08-10 the **only job in CI where the assertions about the built
   bundle actually execute**.

   > **The three steps, and why the test one is here rather than in `ci`**
   > *(added 2026-08-10)*. Three suites in `packages/extension` assert things about
   > the **built** bundle rather than about the source tree: the icons it ships
   > (`store-icon.acceptance.test.ts`), the manifest a browser will parse
   > (`build-targets.acceptance.test.ts`), and the JavaScript built-ins it calls
   > (`browser-floor.acceptance.test.ts`, `dd.md` DD-35). All three treat an absent
   > or stale `.output/` as **no evidence** and skip with a printed reason instead
   > of passing — the honest behaviour, and until now permanently the outcome in
   > CI, because job 1 runs `pnpm -r test` with nothing built but `@say-again/shared`.
   > Measured: the icon suite alone was 13 passed / **10 skipped**, and among the
   > ten was the only end-to-end assertion that the artwork inside the shipped
   > bundle is byte-identical to the store listing's — the very defect it was
   > written for. This job already produces a real build, so the tests run here at
   > no extra build cost; building both targets in job 1 instead would cost about a
   > minute and a half on the most frequently run job for the same result.
   >
   > **`zip:firefox` is one command, not two.** `wxt zip` is not "package what is
   > already built" — it runs a full build first — so the single step writes
   > `.output/firefox-mv3` **and** both archives (the add-on zip and the sources zip
   > AMO requires for review), closing the Firefox-manifest checks and the archive
   > check together. **The order is load-bearing:** both builds must land before the
   > test step, because the freshness rule those suites use is "newer than every
   > file that decides its contents", so a test step wedged between the two builds
   > would silently skip half of what it was added for and still report green.
   >
   > **And in this job a skip is a failure, which is the half that makes the rest
   > mean anything.** A skipped Vitest suite exits 0, so every way the freshness
   > rule can go wrong on a runner — a later step that rewrites a file under
   > `packages/extension/src` after the build, a bundle restored from a cache
   > instead of built, a build that half-failed — would give a **green** job whose
   > only trace is a line on stderr nobody reads. Measured: making one input newer
   > than the bundle skips six assertions and the command still exits 0. The suites
   > are right to skip — an absent or stale build is no evidence, and no evidence
   > must never read as a pass — but the *job* is wrong to accept "no evidence" as a
   > result, and here alone it cannot be one, because this job built both targets
   > two steps earlier. So the step greps its own output for the shape all three
   > suites announce a skip in (`<suite>.acceptance: SKIPPING …`) and fails on a
   > hit, naming the file that was newer. The fix for that red is never to relax
   > the freshness rule; it is to find out what wrote that file after the build.
   >
   > **Cost:** roughly 1.5–2.5 minutes added to this job per push. Accepted
   > deliberately — CI minutes are money — because the alternative is a suite that
   > is green precisely where it is not looking.

   > **Rewritten 2026-08-04, and the reason is worth keeping.** The job used to
   > build with `PROD_`-prefixed secrets falling back to
   > `https://prod-backend-not-configured.invalid`, and upload the result as a
   > downloadable artifact. Two things were wrong with that. First, the placeholder
   > is a value `build-release.mjs` **rejects** — its guard refuses any `.invalid`
   > host — so the canary was guarding a path the release can never take, and
   > proved only that a prod-mode build compiles. Running the real script instead
   > exercises what actually protects a release: `host_permissions` derived from
   > the backend URL (T-32), the Stripe link genuinely present in the built JS, and
   > no forgotten `trycloudflare.com` tunnel address. All three of those failures
   > are **silent** — the bundle builds, the store accepts it, and the first symptom
   > is on a user's screen. Second, the artifact was described here and in the job's
   > own comment as the file Lev uploads, which stopped being true on 2026-07-29;
   > with §6.6's release workflow now uploading a real zip, leaving a second,
   > downloadable, *placeholder* zip in the repository would mean the wrong one is
   > the easy one to find. Nothing is uploaded now, so there is exactly one way to
   > obtain an uploadable bundle. The job name is deliberately unchanged, in case a
   > branch-protection required-check is pinned to it.

4. **firefox-addon** *(added 2026-08-05, §6.7)* — install → build `shared` →
   **`build:firefox`** → **`lint:firefox`**, which is `web-ext lint`: AMO's own
   validator, the same one Mozilla runs at review. The order is load-bearing rather
   than tidy — `.output/firefox-mv3` is not committed, so linting before building
   would validate a folder that is absent or, worse, left over from an earlier run.
   `web-ext lint` exits 1 on an absent or empty directory (measured), so a job that
   built nothing fails loudly rather than passing vacuously.

   > **What this job is for.** Nothing else in CI would notice a Firefox-only
   > regression: the `e2e` job drives Chromium, and `extension-build` builds the
   > Chrome store zip. Before this existed, the Firefox artifact was rejected by
   > AMO's validator outright — the extension name was 47 characters against a
   > ceiling of 45 — and no command in the repository would have told anyone.

**Deliberately NOT in CI — the Firefox smoke run** (`packages/extension/e2e/firefox/`,
`pnpm --filter @say-again/extension e2e:firefox`). It loads the built add-on into a
real Firefox over the remote debugging protocol and asserts the content script
mounted **and** that the background page came up. It is fast (~4 s, headless) and it
is **not wired in**, for one honest reason: its load-bearing step has only ever been
run on Windows, and Linux could not be verified from the machine that built it. It
also needs a second browser download. **Run it by hand** before a Firefox release and
after touching the mount path, the background entrypoint, or the build target.
Turning it on later is two lines, written into the job's own comment (`DW-110`).

**Deliberately NOT in CI — the live-YouTube suite**
(`packages/extension/e2e/live/`). It runs the production build against the real
youtube.com, so it is slow by nature (minutes, mostly waiting out real ads — a
measured pre-roll ran 75 s), needs a visible browser, and has a third outcome
besides pass/fail: `INCONCLUSIVE`. A robot cannot act on that, and wiring it into
CI would make the trunk red for reasons nobody introduced. It stays a **manual
gate** — run it after navigation/seeking or review-player changes, and before a
release (see `CLAUDE.md`).

Deliberately deferred: linting (no linter is configured anywhere in the repo;
setting up ESLint for a Vue 3 + TS monorepo is its own task) and coverage gates.

## 5. CD backend: Cloud Run

### 5.1 Dockerfile

Multi-stage build at the repo root:

- **Build stage** — `node:24-slim`, pnpm via corepack (which reads the root
  `packageManager` field, so the version matches local dev and CI instead of
  being pinned a second time). Manifests and the lockfile are copied first so the
  dependency layer caches across code edits; `shared` builds before `backend`
  because its `exports` point at `dist/`. Finishes with
  `pnpm --filter backend --prod deploy --legacy /app` — a pruned, self-contained
  bundle with no dev deps and no workspace symlinks. (`--legacy` is required on
  pnpm 10 for a workspace that does not use injected dependencies.)
- **Run stage** — slim `node:24`, copy the pruned bundle, `USER node`,
  `node dist/index.js`. No `.env`, no key files; `.dockerignore` keeps them out
  of the build context entirely.

### 5.2 One-time GCP setup — **manual (Lev)**, in the web console

`gcloud` is not installed on the dev machine, so this is console work, not
commands. Order matters: 3 before 5, 5 before the first button press.

1. Enable APIs: Cloud Run, Artifact Registry, **IAM Service Account Credentials**
   (the last one is what performs the impersonation in step 4).
2. Create an Artifact Registry docker repository in `europe-west3`.
3. **Deployer** service account (`github-deployer`), roles: Artifact Registry
   Writer, Cloud Run Admin, Service Account User.
4. **Workload Identity Federation instead of a downloadable key** (Lev,
   2026-07-28 — reversing the same day's "no deploy robot"). Pool + OIDC provider
   for `https://token.actions.githubusercontent.com`, mapping `google.subject` ←
   `assertion.sub` and `attribute.repository` ← `assertion.repository`, and — the
   one step that must not be skipped — an **attribute condition**
   `assertion.repository == '<owner>/<repo>'`. Without it every repository on
   GitHub can enter the pool, which is strictly worse than the key this replaces.
   Then grant `roles/iam.workloadIdentityUser` on the deployer SA to
   `principalSet://…/attribute.repository/<owner>/<repo>`. The provider's full
   resource name is a **variable, not a secret** — no credential is created, so
   there is nothing to rotate or revoke.
5. **Runtime** service account with Cloud Translation access, attached to the
   Cloud Run service — this is what replaces the key file (§3). The deploy
   workflow re-pins it on every deploy via `--service-account`.
6. **Create the Cloud Run service by hand, once, before the first button press.**
   The workflow sets no env vars by design (§3), so a service created by the
   button would boot with an empty environment, fail `config/env.ts` fail-fast,
   never turn healthy, and fail the deploy. Create it in the console on the
   placeholder image `us-docker.pkg.dev/cloudrun/container/hello` with the full
   §3 env set, the runtime SA attached, unauthenticated ingress and min
   instances 0; the first press then swaps only the image and preserves all of it.
   Do **not** set `PORT` — Cloud Run injects it.

### 5.3 Deploy workflow (`deploy-backend.yml`)

`workflow_dispatch` only — the button in the Actions tab **is** the prod approval
gate. Steps, in order:

1. `supabase link --project-ref <prod>` + `supabase db push` — pending migrations
   first, so new code never meets an old schema (§5.5).
2. Authenticate to GCP (`google-github-actions/auth@v2`, `workload_identity_provider`
   + `service_account` — Workload Identity Federation, no downloadable key; §5.2).
3. `docker build` → push to Artifact Registry, tagged with the commit SHA — so
   every deploy is traceable to an exact commit, and a rollback is a re-deploy of
   an older tag.
4. `gcloud run deploy --allow-unauthenticated`.
5. Smoke test — **two** curls, because they fail differently: `<service-url>/health`
   proves the container booted and passed env validation, and
   `<service-url>/review-player.html` proves the one route a YouTube page frames is
   actually being served. A 404 on the relay is invisible to `/health` and surfaces
   only as review cards that quietly lose their audio (DD-27, §5.4).

**Why the button only appears once this is on `main`:** GitHub reads
`workflow_dispatch` robots from the default branch. A deploy workflow sitting on
an unmerged branch produces no button at all — merge first, then the button
appears.

### 5.4 Runtime configuration

Set once on the Cloud Run service, from the §2/§3 matrices:

- **Ingress: allow unauthenticated.** Not a shortcut — the extension calls the
  backend directly carrying its own JWT, and the review relay page must be
  fetchable by an ordinary browser. The workflow passes `--allow-unauthenticated`
  explicitly rather than relying on console state, so a re-created service cannot
  come back private and silently break review audio.
- **Min instances 0** (scale to zero — free at MVP traffic). Startup CPU boost is
  on by default for new services.
- Attach the runtime service account — this is what makes ADC work.
- **`POSTHOG_API_KEY` and `POSTHOG_HOST` absent is a valid booting state, and
  deliberately so** (DD-32). Neither is in `REQUIRED_VARS`, so the startup check
  does not validate them and the container boots normally without them — the
  same precedent as `GOOGLE_APPLICATION_CREDENTIALS` (§5.5, prereq P3). Absent
  means analytics is **unconfigured**, not broken: `POST /a/e` still exists,
  still validates and scrubs the body, and still answers `204`, forwarding
  nothing. That is on purpose in three directions at once — a developer running
  the stack locally needs no key; the store build behaves identically until a
  key exists; and the client cannot tell configured from unconfigured, so it
  never branches on it and never retries into a hole. The failure mode to know:
  **a wrong or expired key looks exactly the same from outside** — `204`, no
  error, no user-visible change, and no events in PostHog. Nothing here will
  ever alert; the only check is looking at the PostHog project.

> **Cold start versus the review player's 6-second budget — measured, then closed
> (DW-62).** The review card waits `PLAYER_READY_TIMEOUT_MS = 6000`
> (`packages/extension/src/lib/review/embedded-player.ts`) for the relay page
> **and** the framed YouTube embed to report ready; past that it degrades to a
> text-only card (DD-27's fallback floor, recorded as T-65). With min instances 0
> the first request after an idle period also pays a container cold start inside
> that same budget, and the failure is quiet — the learner just gets a card with
> no audio, and nothing errors anywhere.
> **Measured 2026-07-28** against the deployed service after roughly an hour idle:
> `GET /review-player.html` cold = **3409 ms**, the same request warm = **85 ms**.
> More than half the budget spent before YouTube's embed (1–3 s on its own) has
> said anything — and the same 3.3 s lands ahead of the first `/translate` after
> idleness, where NFR4 allows 2 s in total.
> **Closed 2026-07-29 by option (b), applied twice, with min instances still 0:**
> the relay is warmed when the review session *opens* rather than when the first
> card renders, and the backend is warmed when the subtitle strip first goes
> active for a video — `warmForReview()` and `warmForTranslation()` in
> `packages/extension/src/lib/warm-backend.ts`, called from `stores/review.ts` and
> `components/redesign/RollingSubtitles.vue`. The two latches are one-directional
> rather than symmetrical: a review opened moments after the strip appeared fires
> no second request, because in production the relay and the backend are one
> origin and the strip already woke it — while the strip goes on re-warming **once
> per video**, deliberately, since a tab left open for hours would otherwise be
> cold again by video five. The price of that trigger, stated rather than hidden:
> somebody who only watches, and never captures anything, still wakes the backend
> once per captioned video. Free on the free tier, but spend for nothing.
> The two costlier options were not needed and stay on the shelf: (c)
> `--min-instances=1`, which leaves the free tier, and (d) serving the relay as a
> static file via `WXT_REVIEW_RELAY_URL` — free to host, but a second deploy
> target to run. They remain the only two that remove the cold path rather than
> hide it.
> The numbers, the rejected alternatives and the two shipped halves (DW-67, DW-68)
> are in the deferred-work register under **DW-62**, resolved. **Closed for the
> common case, not for every case:** because that shared latch never expires, a tab
> left sitting after the strip has already claimed the origin gets no review
> warm-up at all, and that card pays the whole 3409 ms in silence. The trade is
> right where it applies — what was missing is that the residual was written down
> nowhere, which is why it is now **DW-74**, open, in the same register. Option (c)
> above is what closes it and the rest of the family in one move.

### 5.5 Prod DB migrations — automated in the deploy button

Decision revised 2026-07-22 (Lev: recurring delivery must be one button, no manual
SQL). Follows the official Supabase multi-environment flow.

- **The repository is the source of truth.** Migration files live in
  `supabase/migrations/<timestamp>_<name>.sql` under Supabase's timestamped
  naming, and those timestamps ARE the live history's version keys.
  This reverses an earlier belief — the old file headers claimed "the canonical
  history lives in Supabase; this directory is kept in parity for review" — and
  that belief is exactly what caused **DW-61**: three migrations were applied live
  and never committed, so for weeks the repo could not rebuild the database and
  nothing said so. Two consequences worth stating as rules: never keep a second
  migration directory, and never apply DDL to a project without committing the
  file in the same change.
- The deploy workflow runs `supabase link` + `supabase db push` **before**
  building and deploying the image: one button ships schema and code, in the only
  safe order. `db push` applies only what the target project has not seen, so
  pressing the button with no new migrations is a database no-op — including the
  very first press, which bootstraps the empty prod DB with the whole set.
- **Per release the rule collapses to: merge the migration file, press the button.**
- **Prod updates preserve user data.** Migrations are additive schema changes
  applied to the existing database; the database is never recreated and rows are
  never touched unless a migration's own SQL says so.
- Caveat, if the CLI is ever pointed at **dev**: mark `001` as applied first
  (`supabase migration repair --status applied 20260601000000`). It is the only
  file with no entry in the dev history — the `translations` table was created
  before migration tracking was switched on. Every other filename already matches.

## 6. CD extension: Chrome Web Store

1. **Prerequisite — T-32 (P1): done.** `wxt.config.ts` derives the
   `host_permissions` backend origin from `WXT_BACKEND_URL` via the
   `manifest: () => ({…})` function form. This is not cosmetic: a hardcoded
   `http://localhost:3000` makes a production build impossible, because the store
   bundle would be asking for permission to reach the developer's own machine.
   Verified by building with a real Cloud Run URL — both `host_permissions` and
   the review relay resolve to that origin.
2. **Build: `pnpm release:extension`** (`scripts/build-release.mjs`) — one command
   that produces the uploadable zip in `packages/extension/.output/`. The script
   **holds the production values** (`WXT_BACKEND_URL`, `WXT_STRIPE_PAYMENT_LINK`)
   as named constants and **refuses to build** if one is missing or malformed, so
   the store can never receive a build that lost a variable. That refusal is the
   point: a build without the payment link is a valid bundle the store accepts,
   and the only symptom is every user's Upgrade button answering "temporarily
   unavailable". After the build it re-reads the produced bundle — the backend
   origin must be in `host_permissions`, the payment link must be present in the
   built JS, and no leftover `trycloudflare.com` tunnel address may survive from
   manual testing — and exits non-zero naming which check failed. `--dry-run`
   prints the values and the version without building. The CI `extension-build`
   job (§4) runs this same command as a canary for prod-build breakage; since
   2026-08-04 it publishes no artifact at all.

   > **A fourth guard, added 2026-08-04: the artifacts must be *fresh*, not merely
   > present.** The three checks above ask "is the value there?" and never asked "did
   > *this run* produce this file?" — and `pnpm --filter <name>` **exits 0 when it
   > matches no project**, printing only "No projects matched the filters". So after a
   > package rename every build step would succeed having built nothing, the
   > verification would inspect *yesterday's* bundle, find a correct backend origin
   > and a correct payment link in it, and print ГОТОВО. Demonstrated rather than
   > argued: with `.output` backdated 18 hours and `pnpm` stubbed to match nothing,
   > the old script exited **0** with both checks "passing". The run now records its
   > start time and refuses any artifact written before it — the manifest, the bundle
   > file the link was found in, and the zip. A 2-second slack absorbs filesystem
   > granularity; a real leftover is hours behind, not seconds.
   >
   > The same change removed a **redundant second build**: `wxt zip` runs the build
   > itself (`registerWxt` → `internalBuild` → zip, and `internalBuild` opens by
   > wiping the output directory), so the separate `build` step produced nothing the
   > `zip` step did not. Established from wxt's source, not from timings. It cost
   > ~57 s per run — invisible at one release by hand, paid on every push now that
   > §4's canary runs this script.
   > **Settled 2026-07-30 (Lev): the payment link shipped.** This was an open point
   > while §8 still planned a first release carrying no payment link. Stripe went
   > live on 2026-07-29, *before* the first store build, so that plan was overtaken
   > by events: `1.0.1` went to the store **with** the live `buy.stripe.com` link and
   > this script's guard was never relaxed. Nothing here needs deciding any more; the
   > §8 paragraph describing a build without it is history and is marked as such.
3. **One-time CWS registration — manual (Lev):** developer account ($5 one-time),
   then the first listing: name, description, icons, screenshots, category, and a
   **privacy policy URL** — required for extensions requesting `storage` /
   `identity`. The policy is live at
   `https://levafedorov.github.io/say-again-privacy-policy/` (repo
   `say-again-privacy-policy`, GitHub Pages); Lev does a final content pass before
   submission. The first review takes days.
4. **Versioning:** bump the extension `version` before every zip intended for the
   store; a patch bump per upload is enough. The store rejects a re-upload of a
   version it already has. The same bump is the trigger to prune `prod-reports/`
   (`node scripts/prod-reports.mjs prune`) — screenshots are kept for the two most
   recent versions only, see that folder's `README.md`.
5. **Post-publish loop closure — done 2026-07-29.** The published extension gets its
   permanent **prod extension ID** → `https://<prod-id>.chromiumapp.org/` is added to
   the Google OAuth client and to the prod Supabase redirect allow-list → Google
   sign-in verified end to end. Until that is done prod Google sign-in cannot work,
   and it could not be done earlier, because the ID does not exist until Google
   issues it. Both allow-lists keep the dev ID alongside the prod one — dev sign-in
   runs on the first, and removing it breaks local work in a way that reads as an
   auth bug.
6. **Agreed 2026-07-30, scoped 2026-08-04 — the extension's own one button, and
   where that button deliberately stops.** Today the backend half of a release is a
   single click and the extension half is entirely Lev's hands: bump the version,
   build the zip locally, open the store, upload, fill the listing, submit. That
   asymmetry is the remaining delivery bottleneck, and it grows with release
   frequency rather than staying constant. The target is the same shape the backend
   already has, with one deliberate exception — **submission stays a human action**:

   | Today (Lev's hands) | Target |
   |---|---|
   | version bumped by hand | the agent bumps it and writes the changelog from the commits since the last tag |
   | zip built on the laptop by `pnpm release:extension` | zip built in CI from the verified commit, with the §6.2 guards unchanged |
   | uploaded through the store's web UI | uploaded into the item's **draft** through the Chrome Web Store API from the same workflow |
   | submitted for review by hand | **unchanged — Lev submits**, see the draft constraint below |
   | "did it land?" answered by looking | the agent runs real scenarios against prod after the deploy and sweeps the logs (§10) |

   **Why submission does not move (Lev, 2026-08-04).** A store item has **one
   draft**, and it holds the uploaded package *and* the listing metadata together:
   Package, Store listing, Privacy practices and Distribution are tabs of the same
   draft, and `Submit for Review` submits all of it as a single unit. An automated
   "upload and submit" would therefore post whatever state the listing tabs happen to
   be in at that moment — including a description Lev is halfway through rewriting.
   Splitting the two API calls removes that collision rather than managing it:
   **upload** stages the bundle in the draft and does not touch the published
   version, so it is safe to run unattended on a release commit; **publish** is the
   irreversible step, and it is Lev's — by §10's authority split, and now also by the
   platform's own shape.

   **Three platform facts, verified against Google's documentation 2026-08-04.** Each
   one costs a review cycle to rediscover:

   - **Listing metadata is not writable through the API.** Description, screenshots,
     category and the Privacy practices answers are dashboard-only. This is not a
     limitation to work around — it coincides exactly with what was already Lev's.
   - **The Store listing and Privacy tabs must be filled in by hand before an item can
     be published through the API at all.** Already satisfied: the listing was filled
     in by hand and published — `1.0.1` first, `1.1.0` current.
   - **A visibility change resets the API's permission to publish.** The API cannot
     publish at a visibility that has never been published manually — so the release
     that takes the listing from `unlisted` to public must be submitted by hand, and
     automated submission, if it is ever wanted, could only begin with the release
     *after* that one. Since submission is Lev's regardless this costs nothing today;
     it is recorded because it is invisible until the day it fails.
     **The listing went public on 2026-08-08.** Whether that spent this constraint
     depends on something not recorded here: the API's permission unlocks only if a
     release was *submitted by hand at the new visibility*, which is not the same act
     as flipping visibility on an already-published item. Verify before relying on it
     — the failure mode is a rejected automated publish, not a wrong build.

   **The token CI holds can publish, and no narrower one exists.** Upload, publish
   and `fetchStatus` all take the single scope
   `https://www.googleapis.com/auth/chromewebstore`; the only narrower scope,
   `…/chromewebstore.readonly`, cannot upload. So "CI never publishes" is a property
   of **our code**, not of the credential — there is no way to hand the runner a
   token that is physically incapable of submitting. Two consequences, both real:
   the repo must contain no publish call at all (asserted by a test, not by
   inspection), and the refresh token is a credential that could submit this
   extension for review if it leaked, which is why it is a repository secret and why
   `cancelSubmission` exists as the recovery path.

   **API version, pinned 2026-08-04:** `v2`, host `chromewebstore.googleapis.com`,
   resources `publishers/{publisherId}/items/{itemId}` — `:upload` (on the
   `/upload/v2/…` media path), `:fetchStatus`, and the `:publish` we do not call.
   `v1.1` is the pre-October-2025 version; Google documents no sunset date, so this
   is a choice for the current shape rather than a forced migration.

   What does **not** move: the decision to release, the submission itself, and the
   listing copy and screenshots (§10's authority/hands split). And Google's review
   still takes days; nothing here shortens that.

### 6.7 Firefox / AMO — a build target, deliberately not a release path

Added 2026-08-05 (`DD-33`). Say the boundary out loud, because the rest of this document is
Chrome-only and silence there has already cost this project once: until now `srs.md` NFR18
claimed the extension "must function correctly and identically on Chrome … and Firefox", the
root `README.md` called Firefox "a supported target via WXT", and an Epic 1 story carried a
**ticked checkbox** for verifying Firefox artifacts — while no command in the repo had ever
produced one. A claim nobody can run is worse than an absence, because it is read as coverage.

**What now exists:**

| | |
|---|---|
| `pnpm --filter @say-again/extension build:firefox` | a loadable MV3 add-on in `.output/firefox-mv3` |
| `pnpm --filter @say-again/extension lint:firefox` | **AMO's own validator** (`web-ext lint`) over that build — the same one Mozilla runs at review |
| `pnpm --filter @say-again/extension zip:firefox` | the add-on zip **and** the sources zip AMO requires for review |
| `pnpm --filter @say-again/extension e2e:firefox` | a smoke run: the add-on loaded into a real Firefox, with the content script asserted mounted **and the background page asserted alive** — run by hand, not in CI (`DW-110`) |

**What does not exist, and is not an oversight:**

- **No upload path.** There is no `amo-upload.mjs` beside `cws-upload.mjs`, no `web-ext sign`,
  no AMO credentials and no release-workflow job. AMO uses a different auth model (a signed
  JWT, not an OAuth refresh token), so this is a second integration rather than a flag.
- **No Firefox listing.** The Firefox build carries its **own `name`** — 44 characters, because
  AMO's ceiling is 45 and the Chrome listing's name is 47 and fails validation outright.
- **The release scripts stay Chrome-only on purpose.** `STORE_ZIP_SUFFIX` and
  `CHROME_ZIP_SUFFIX` remain `-chrome.zip`, which is what stops `pnpm release:upload` from ever
  reaching for a Firefox artifact — or, worse, for the sources zip, which WXT writes **second**
  and which would therefore win any "newest file" rule. That trap was defused before Firefox
  existed (§6.2) and this section is why it was worth doing then.

**Two things a first Firefox release will need from Lev, neither of which an agent can do:**

1. **One Supabase entry.** Google sign-in on Firefox redirects to a URL Gecko derives from the
   add-on id — fixed, public, and already permitted by the backend's allowlist:
   `https://f8b3bc69daf74e11dce2875a338143871fb212a1.extensions.allizom.org/`. It must be added
   under Authentication → URL Configuration → Redirect URLs. Google itself needs **nothing**:
   our OAuth flow redirects to Supabase's callback, so Google never sees this URL.
2. **A data-collection declaration he has read.** AMO has required
   `browser_specific_settings.gecko.data_collection_permissions` for new listings since
   2025-11-03. It is a legal statement shown to users at install, and its consequence is a
   product one: Mozilla **forbids** requiring `technicalAndInteraction`, so **on Firefox
   analytics is opt-in and will mostly be off**, and below Firefox 140 it is off always. Chrome
   is untouched.

## 7. Prerequisite code changes — all done

| | Change | State |
|---|---|---|
| **P1** | derive `host_permissions` from `WXT_BACKEND_URL` (T-32) | done; re-asserted when `main` merged, where it had regressed to a hardcoded origin |
| **P2** | `packages/backend/.env.example` (names + comments only) | done |
| **P3** | `GOOGLE_APPLICATION_CREDENTIALS` no longer required — falls back to ADC on Cloud Run; local dev keeps the file path | done |
| **P4** | `GET /health`, dependency-free and mounted first | done |
| **P5** | drop the unused `SUPABASE_PUBLISHABLE_KEY` line from the local `packages/backend/.env` | **manual (Lev)** — the file is untracked and exists only on the laptop |
| **P6** | root `package.json`: `engines.node`, `packageManager` | done |

## 8. Rollout order

Each step is labeled **agent** (executable by the coding agent) or **manual (Lev)**
(external dashboards, payments, accounts).

| # | Step | Who | State |
|---|---|---|---|
| 1 | Prereq code changes P1–P6 | agent | done (P5 is Lev's, §7) |
| 2 | CI: `e2e` + `extension-build` jobs | agent | done |
| 3 | Dockerfile + local `docker build` / `docker run` smoke test | agent | done — image builds, boots on dummy env, `/health` 200 |
| 4 | `deploy-backend.yml` | agent | done |
| 5 | Migration directory unified, whole set committed (DW-61) | agent | done 2026-07-27 |
| 6 | **Prod Supabase project** — create in Frankfurt; auth settings (email templates with `{{ .Token }}`, redirect list, Google OAuth, **Resend SMTP**); create the CLI access token; store token + DB password + project ref in GitHub | **manual (Lev)**, agent supplies exact settings | **done 2026-07-28** except the GitHub secrets, which fold into step 7 |
| 7 | **One-time GCP setup** (§5.2), including WIF and the hand-created Cloud Run service; GitHub secrets + variables | **manual (Lev)**, console only — `gcloud` is not installed locally | **done 2026-07-28** — WIF pool + OIDC provider carrying the `assertion.repository` condition, the deployer and runtime service accounts, the Artifact Registry repo, the hand-created Cloud Run service, and the GitHub variables/secrets the workflow reads (`deploy-backend.yml` resolves `vars.GCP_WIF_PROVIDER` on every run). Step 8 could not have happened without it. |
| 8 | **Press the deploy button**; then point `api.say-again.app` at the deployed service (§2.1) | Lev's button; the agent verifies | **done 2026-07-28** — `https://api.say-again.app/health` → 200, `/review-player.html` → 200 |
| 9 | **CWS registration** + first submission, using the zip from `pnpm release:extension` (§6) | **manual (Lev)** | **done** — the first submission was `1.0.1`, published **unlisted** on purpose: it opened by link and was not searchable, so a real store build existed with no public audience while the review pipeline was proved. **That period ended 2026-08-08: the listing is now public and searchable, and the published build is `1.1.0`.** It carries the live payment link (§6.2). |
| 10 | Post-publish: prod extension ID → OAuth/redirect updates → full prod pass | mixed | **done 2026-07-29/30** — the prod extension ID is registered, both sign-in paths verified against prod (Google **and** email), and the full journey walked through: capture → translate → **review a card with audio**, the one leg no harness can reach (DD-27's relay, end to end, confirmed by ear). Defects found during the pass go through the §13 batch process, not into this table. |
| 11 | **Stripe live mode**: live keys, live Payment Link, webhook endpoint → `https://api.say-again.app/webhooks/stripe`, portal config; then swap the two Cloud Run vars and rebuild the extension with `WXT_STRIPE_PAYMENT_LINK` | **manual (Lev)** | **done 2026-07-29** — verified end to end with a real EUR 4.99 charge: Pro activated, the portal opened from the extension, cancelling and then ending the subscription flipped the profile back, and the charge was refunded |
| 12 | **PostHog project** (DD-32): create it **in the EU region**, set a **billing / event cap** on it, then add `POSTHOG_API_KEY`, `POSTHOG_HOST=https://eu.i.posthog.com` **and `POSTHOG_ENVIRONMENT=prod`** to the Cloud Run service. **In that order.** Forgetting the third stamps every production event `dev` and the production dashboards read zero — recoverable, since the events are still there to relabel, but only once somebody notices. | **manual (Lev)**, console only | **pending** — see the three notes below |

**Step 12, in the order the three parts have to happen — and why the order is not
cosmetic.**

1. **Create the project in the EU region.** The region is fixed to a project at
   creation and cannot be changed afterwards; a US-region project with
   `https://eu.i.posthog.com` in our environment simply does not ingest, silently
   (the route still answers `204` — §5.4). It is also **published text**: the
   privacy policy names the European Union as where the data is processed
   (`docs/store/listing.md` §5), so picking US means editing the policy, not just
   an environment variable.
2. **Set a billing / event cap before the key is live.** `POST /a/e` and
   `POST /a/uninstall` are public and unauthenticated by design (DD-32), so a
   determined caller can forge install ids and burn the event quota. Code cannot
   set a cap and no guard in the backend can substitute for one — without it the
   endpoint's worst case is a bill rather than a shrug. Setting it first means
   there is never a window where the key works and the cap does not exist.
3. **Then add the two variables to the Cloud Run service** — by hand, once,
   exactly like the Supabase and Stripe values (§3). No redeploy is needed to
   *keep* them, and the deploy button never touches them.

**A free PostHog organisation is limited to one project, so dev and production
share it** — which is why every event carries a backend-stamped `environment`
(`dev` | `prod`) that no client can set (`docs/mvp/srs.md` AC-109). Hand testing
is therefore filterable but not separable, and analytics events cannot be
selectively deleted. **Splitting into two projects later is deliberately a
no-code change:** a different `POSTHOG_API_KEY` on the production service, and
nothing else.

**What live Stripe looks like, for whoever comes to it next.** Product `Pro`
(`prod_UyVMu7hJ89QoSh`) with one price (`price_1TyYLIHXP6NBvjItpSIirp0C`): **EUR 4.99
monthly, `tax_behavior: inclusive`, `usage_type: licensed`**. The currency and the tax
behaviour are **immutable on a Price** — changing either means creating a new price and
repointing the Payment Link, which keeps its URL, so the extension does not need
rebuilding for a price change. Inclusive was chosen so that registering for VAT later
lowers our net rather than raising what existing subscribers pay. Payouts settle to two
accounts, CZK to the Czech bank and EUR to Wise, so euro revenue arrives unconverted.

**Radar plan: `Lite` (free), chosen 2026-07-29.** Lite carries the two protections that
matter for a cheap instant-delivery digital subscription — AI risk evaluation and **card
testing prevention**, which is the actual threat model here. The paid tiers add the
built-in CVC/postal-code rules, fraud analytics and, the one genuinely valuable piece,
the **early fraud warning signal** — a bank flagging a charge *before* the customer
disputes it, which is what protects a young account's dispute rate. None of that earns
its ~1.4 CZK per transaction at zero volume. **Upgrade trigger, deliberately an event
and not a date: the first dispute.** A new account with low volume can be put under
review by a short run of them, so do not wait for a second.

**Why Stripe moved from step 9 to last (Lev, 2026-07-28) — and how it actually went.**
Stripe's activation review wants a reachable product; a published store listing satisfies it
far more directly than any written description, and an account activated weeks before its
first transaction reads as suspicious. The plan therefore accepted a first published build
that could not take money: launch on test-mode keys, `WXT_STRIPE_PAYMENT_LINK` left unset,
Upgrade showing the AC12 "temporarily unavailable" notice, and one store review cycle spent
later to turn it on.

**That cost was never paid.** Activation came through on 2026-07-29, *before* the first store
build, so `1.0.1` shipped with the live keys and the live payment link, and
`scripts/build-release.mjs` kept its guard (§6.2). The paragraph above is retained as the
reasoning that was actually used to order the rollout, not as a description of what shipped.

Deferred backlog: lint, Secret Manager. *(CWS release automation left the backlog on
2026-08-04 — it is the batch `cws-release-automation`, scoped by §6.6 to building and
uploading into the draft; submission stays manual by decision, so what remains of the
old backlog entry is a boundary rather than deferred work. Custom SMTP is
NOT deferred — Resend is a launch requirement, configured in step 6; the built-in
Supabase sender caps at a few emails an hour and would block real signups.
Workload Identity Federation left the backlog on 2026-07-28 — it is now how the
deploy authenticates, §5.2.)*

**Free-tier gap worth knowing before real users arrive:** the Supabase free tier
has **no automatic backups**. Nothing is wrong today — there is no user data — but
the first real signup is the trigger to move the prod project to a paid tier or to
start taking dumps.

## 9. Verification per phase

- **Steps 1–5:** CI green including e2e; the build loads via `chrome://extensions`
  → "Load unpacked" from `packages/extension/.output/chrome-mv3`, produced locally
  by `pnpm release:extension` (§6.2). **CI publishes no downloadable zip** — it did
  when this line was written, and that artifact was removed on 2026-08-04 (§4).
- **Step 6:** a test signup email arrives carrying an OTP code. (Tables appear
  later — the first button press applies the migrations.)
- **Step 8:** the deploy run is green **including the migration step**; the prod
  Supabase dashboard shows the full schema — `translations`, `profiles`, `videos`,
  `cards` with its six `srs_*` / `phrase_end_seconds` columns, the `translation_usage`
  ledger (DD-36), and the five database functions the backend calls. Confirm those
  with a query rather than by reading the dashboard — a missing function is the one
  failure this whole list otherwise sails past:

  ```sql
  select distinct proname from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and proname in ('apply_card_review',
                     'create_card_within_limit',
                     'bulk_create_cards_within_limit',
                     'merge_profile_settings',
                     'reserve_translation_budget');
  ```

  (`distinct` because `pg_proc` holds one row per overload — without it, five rows
  could in principle be reached with one function missing and another overloaded.)

  **The rule this list states is "every RPC the backend calls", and keeping it true
  belongs to whoever adds one: a change that introduces a `.rpc(…)` call adds its
  name here, in the same branch.** That sentence is here because its absence is what
  let the list drift **twice** — `merge_profile_settings` was missing from the day
  the query was written, and `reserve_translation_budget` from the day the daily
  translation budget shipped (DD-36); both were added on 2026-08-09. `handle_new_user`
  is deliberately not in the list: it is a trigger (T-37), not something the backend
  calls.

  **Fewer than five rows means the backend is ahead of its migrations — stop the
  deploy.** Nothing else in this checklist can see that state: the tables are all
  present and `/health` answers 200, while every path that needs the absent function
  answers `503` — card saves on `PGRST202`, and translation the same way when it is
  `reserve_translation_budget` that is missing, because the budget fails closed by
  design (DD-36). The extension reads `503` as transient and retries forever,
  and because hydration only runs on a fully drained outbox, the user's cards
  silently stop arriving from their other devices — with nothing red on screen.
  To be clear about what this failure is and is not: a missing function means
  **`503` on that path**, never silent unlimited operation. A backend without
  `create_card_within_limit` does not save cards past the cap — it does not save
  cards at all; one without `reserve_translation_budget` does not translate past
  the day's budget — it does not translate at all.
  Then `curl https://<cloud-run>/health` → 200; a
  translate call through the deployed backend succeeds — this is what proves ADC
  and Translate access, since nothing else exercises the attached service account;
  `curl https://<cloud-run>/review-player.html` returns the relay page, and
  **that one was timed from cold** — 3409 ms against 85 ms warm, which is the
  measurement the two warm-ups came out of (§5.4). Then, with the domain pointed,
  both URLs must answer identically under `https://api.say-again.app` — that is
  the origin the published extension will actually call, so a green `run.app` and
  a broken custom domain is a passing test of the wrong thing.
- **Steps 9–10:** install the store build and run the full journey against prod:
  sign in (email + Google) → capture → translate → **review a card with audio**
  (the relay path end to end, which no snapshot test can cover) → sync across two
  browsers. Billing is deliberately out of this pass, but not for the reason once
  written here: it was verified separately, on the live account, in step 11 — and
  repeating it costs a real charge, so it is not folded into a pass that gets
  re-walked. **Step by step, with the prod SQL to confirm each result:
  `delivery/prod-manual-check.md`.** That runbook exists because half of this pass
  needs a live inbox, a real Google account and a human ear on the review audio.
  **Capture is no longer part of that argument:** the timedtext sniffer — the
  MAIN-world script every transcript comes from — is exercised end to end by
  `e2e/live/checks/capture.mjs` against real youtube.com (DW-70, resolved
  2026-07-29). It needed two Chromium flags rather than a different design:
  YouTube answers `/api/timedtext` with an empty body to a client it treats as
  automated.
  What the agent already verified on 2026-07-28, and the runbook therefore skips:
  `/health` 200, `/review-player.html` 200, and a real `POST /translate` through
  `https://api.say-again.app` returning a correct translation, with the second call
  five times faster — which is what proves ADC, Translate access, the database and
  the applied migrations in one shot.
- **Step 11:** Stripe dashboard "send test event" to the prod webhook → 2xx; the
  portal open/close round-trip returns to `https://www.youtube.com`; then the
  money path end to end — pay (smallest live charge, then refund) → manage
  subscription → cancel → the limit returns to 100.

## 10. AI-agent automation beyond CI/CD

Pipelines cover the repeating code path. The remaining **manual (Lev)** steps
split into *authority* (accounts, money, consent — always Lev) and *hands*
(clicking through dashboards) — and the hands part is automatable, because every
dashboard involved has an API the agent already has tooling for.

Ground rules: live-service actions run only on Lev's explicit in-session
go-ahead; keys live in vaults (GitHub secrets, local `gcloud auth`), never in
chat; no irreversible deletions; money and terms-of-service acceptance stay human.

**Bootstrap (one-time), agent-executed after Lev grants access:**

- GCP step-7 setup via the `gcloud` CLI after a single `gcloud auth login` by Lev
  (enable APIs, Artifact Registry, service accounts, roles).
- DNS and sending-domain setup via the Cloudflare and Resend APIs, using
  single-purpose tokens Lev creates and revokes (a Cloudflare token scoped to
  DNS-edit on the one zone; a temporary Resend key deleted after verification).
  *(Done 2026-07-27: `say-again.app` verified, SPF/DKIM/DMARC written.)* Note that
  a narrow token beats a broad OAuth/MCP connection here — exposure is set by the
  scope granted, not by the transport.
- Supabase auth configuration (email templates with `{{ .Token }}`, redirect
  allow-list) via the Management API, using the same access token created for
  migrations; Lev creates the project and reviews the result.
- Stripe live storefront as an **idempotent** script via the Stripe API with a
  **restricted** live key: product, price, Payment Link, webhook endpoint → Cloud
  Run URL, portal configuration. Reproducible 1:1 in test mode first.
- Privacy policy page authored by the agent, hosted on GitHub Pages. *(Done.)*
- Chrome Web Store: **upload into the draft only**, via the CWS API — **done
  2026-08-04**, `.github/workflows/release-extension.yml`. **Publishing (Submit
  for Review) is not automated and will not be.** That is a decision, not
  outstanding work: one draft holds the package and the listing together, so an
  automatic submission would send whatever state the listing happens to be in
  (§6.6). Listing texts and screenshots stay Lev's for the same reason. Anyone
  reading this list for the next thing to build should read that sentence as a
  boundary, not as a gap — the repository deliberately contains no publish call
  at all, and a test asserts it.

**Recurring, agent-operated:**

- Post-deploy verification beyond `/health`: real scenarios against prod
  (translate, sign-in, webhook test event) plus a log sweep — Cloud Run via
  `gcloud`, Supabase via MCP `get_logs` / `get_advisors` — for new error patterns.
- Scheduled routines (weekly): Supabase security and performance advisors, failed
  Stripe webhook deliveries, dependency updates — delivered as a report.
- Release captain: bump the extension version, changelog from commits, press
  **Release extension** and confirm the package reached the draft, draft the store
  listing update — from a single "prepare release". *(Not "attach the CI zip":
  since 2026-08-04 CI produces no downloadable archive at all, §4.)*

Not delegated, ever: card and payment details, terms-of-service acceptance, store
review timing, destructive operations with no rollback path.
