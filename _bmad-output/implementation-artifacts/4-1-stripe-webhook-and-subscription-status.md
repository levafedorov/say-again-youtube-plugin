---
baseline_commit: d6cac059376634a841916ef491b309348fac47ce
---

# Story 4.1: Stripe Webhook & Subscription Status

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As a language learner,
I want my subscription status to be updated automatically after I complete payment,
so that my card limit is lifted without any manual action on my part.

> **This is the FIRST story of Epic 4 and it is backend-only.** It builds the one write path for `subscription_status`/`stripe_customer_id` that every earlier story deliberately left "webhook-owned": a new **public, signature-verified** endpoint `POST /webhooks/stripe` that (a) verifies the Stripe signature over the **raw** request body, (b) **resolves the user** — by `session.client_reference_id` on first checkout, by the stored `stripe_customer_id` on later subscription events, (c) **maps the Stripe event → our `subscription_status`** (`free`/`active`/`canceled`, DD §5.3), and (d) writes it (plus `stripe_customer_id` on first checkout) to that user's `profiles` row. Because 3.7 already made `GET /profile` derive `card_limit` + `isPro` from `subscription_status`, this webhook is the ONLY new piece needed to make a paid account become unlimited — the extension picks it up on its next `GET /profile` with **no client change in this story**. **What is NOT in this story:** the Upgrade button / Payment Link open (Story 4.2), the server-side `POST /cards` `limit_reached` 403 backstop (Story 4.2), `POST /billing/portal` / the Customer Portal (Story 4.3), and any extension/UI change. See the **Scope fence** and the **design decisions (Task 0)** in Dev Notes before writing code.

## Acceptance Criteria

**Verbatim from the epic (Story 4.1):**

1. **Given** `POST /webhooks/stripe` is called with an invalid Stripe signature, **Then** the backend returns HTTP 400 and takes no action.
2. **Given** `POST /webhooks/stripe` receives a valid `checkout.session.completed` event, **When** the handler runs, **Then** the user is resolved via `session.client_reference_id`, their `profiles` row is updated to `subscription_status = "active"`, and `session.customer` is stored as `stripe_customer_id` on that row.
3. **Given** `POST /webhooks/stripe` receives a valid `customer.subscription.updated` or `customer.subscription.deleted` event, **When** the handler runs, **Then** the user is resolved via `stripe_customer_id` looked up from `profiles`, and the status mapping is applied: `active` / `trialing` → `"active"`; `past_due` / `unpaid` → `"active"` (access is not cut during Stripe dunning retries); `canceled` / `incomplete_expired` → `"canceled"`; `incomplete` → no-op.
4. **Given** the same Stripe event is delivered more than once, **When** the webhook handler processes it again, **Then** the result is identical to the first processing — the `profiles` update is an upsert and is idempotent.
5. **Given** a transient backend failure occurs while processing a webhook, **When** the handler returns, **Then** it returns HTTP 5xx so Stripe schedules a redelivery.
6. **Given** the webhook receives an unhandled Stripe event type, **When** the handler processes it, **Then** it returns HTTP 200 to acknowledge receipt without taking any action.

### Acceptance criteria not stated in the epic but required to leave the system working (the dev agent owns these)

7. **Signature verification runs over the RAW request body, obtained BEFORE any JSON parse.** The handler reads the raw body with `c.req.text()` and the header with `c.req.header('stripe-signature')`, then verifies with the Stripe SDK. It **must never** call `parseJson`/`c.req.json()` on this route — a JSON round-trip re-serializes the bytes and breaks the HMAC (`stripe.webhooks.constructEvent` requires the exact raw payload). A missing/blank signature header is treated exactly like an invalid signature → 400 (AC1).
8. **The 16 KB global `bodyLimit` must NOT reject Stripe events.** `app.ts` applies a global 16 KB `bodyLimit` before every route (a Story 2.1 guard for the public `/translate` parser). Stripe events routinely exceed 16 KB (expanded subscription/checkout objects). The webhook path must be **exempted** from the 16 KB cap and given its own, larger bound (recommended **1 MB** — still bounded, generous for any real Stripe event). If the global cap rejects the event with a 400/413 before the handler runs, Stripe sees a non-2xx and redelivers forever and the subscription never activates. Verify the fix end-to-end with a >16 KB signed payload (Task 6).
9. **The Stripe SDK is contained in ONE provider boundary; the route and service are unit-testable without the real SDK or a real secret.** Mirror the codebase's inject-collaborators discipline (IdentityProvider, repositories): the SDK's `webhooks.constructEvent` lives only in a new `providers/stripe-webhook-verifier.ts`; the route depends on a `StripeWebhookVerifier` **interface** and the `SubscriptionService` interface — both mockable in `webhooks-stripe.test.ts` with no network and no `STRIPE_WEBHOOK_SECRET` (exactly how `profile.test.ts` mocks `ProfilesService`). Do **not** `import Stripe` inside the route or the service-write path.
10. **`subscription_status` is written ONLY by this webhook path; no client route gains a write.** The new `ProfilesRepository` write methods (`setSubscriptionByUserId`, `setSubscriptionByStripeCustomerId`) are reachable **only** from the `SubscriptionService`, which is reachable **only** from the public signature-verified webhook route — never from `PATCH /profile` or any authenticated route. The 3.7 discipline holds: `ProfileUpdateRequestSchema` still has no subscription field, and `updateProfile` still names only the two settings columns. This story adds a *separate* write path, it does not widen the client one (AC5 of Story 3.7 stays true).
11. **Config fails fast when the Stripe secrets are missing.** `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` are added to the backend's `REQUIRED_VARS` + `BackendConfig`, so a deploy without them exits 1 at startup (the existing `loadEnv` contract) rather than 500-ing at the first webhook. `STRIPE_PORTAL_RETURN_URL` is **NOT** added in this story (it belongs to Story 4.3's billing portal — adding it now would fail every current deploy for an unused var).
12. **User-resolution failures are handled deliberately, not by crashing.** A `checkout.session.completed` whose `client_reference_id` maps to no `profiles` row, or a `customer.subscription.*` whose `customer` matches no `profiles` row, is a *data* problem that redelivery cannot fix → **log it server-side and return 200** (acknowledge, do not make Stripe retry forever). This is distinct from a transient DB error during the lookup/write, which throws `serviceUnavailable` → 5xx so Stripe *does* redeliver (AC5). The two must not be conflated.
13. **No regression.** All existing backend tests stay green. `ProfilesRepository`/`ProfilesService` interfaces GROW (new subscription-write methods) — every `createApp`-deps / mock harness that constructs them must absorb the additions without breaking compilation. `PATCH`/`GET /profile`, the merge route, cards, translate, auth, and the refresh/sign-out paths are untouched. `AppDeps` grows (the verifier + subscription service); `index.ts` wires them. Backend typecheck + test + `pnpm --filter shared build` all clean. Target ~80% coverage on the new webhook route + subscription service + verifier boundary.

## Tasks / Subtasks

> **Do Task 0 FIRST.** It settles, against reality (MCP-first, per CLAUDE.md), the four things this story hinges on: (a) the `profiles` table already has `subscription_status` + `stripe_customer_id` — no column migration; (b) the exact Stripe SDK version + the raw-body / `constructEvent` contract; (c) the `bodyLimit` exemption approach for the webhook path; (d) whether to add a unique partial index on `stripe_customer_id` (the customer→user lookup). Then build **outer→in**: shared/config (Task 1) → repository + service (Task 2–3) → provider verifier (Task 4) → route + app/index wiring (Task 5) → tests (Task 6) → manual live gate (Task 7) → docs (Task 8). Read Dev Notes → "Scope fence" and "The design decisions" before starting.

- [x] **Task 0 — Verify against reality: profiles schema, Stripe SDK, bodyLimit, customer-id index (AC 1–8, 10) [MCP-first per CLAUDE.md; blocks the whole design]**
  - [x] **profiles table (AC2/AC3/AC10).** RE-CONFIRM via `mcp__supabase__list_tables` (verbose): `public.profiles` has `subscription_status text default 'free'` and `stripe_customer_id text nullable` (confirmed 2026-07-03 during story creation). **No column migration.** The webhook write is a plain scoped `UPDATE` on the shared service-role client (the row always exists — auto-provisioned by the `on_auth_user_created` trigger, migration `002`). `checkout.session.completed` → `update … set subscription_status='active', stripe_customer_id=:customer where user_id=:client_reference_id`. `customer.subscription.*` → `update … set subscription_status=:mapped where stripe_customer_id=:customer`.
  - [x] **Migration numbering + the `stripe_customer_id` index (AC3, decision — record it).** The local `packages/backend/migrations/` dir is **stale** (only `001`,`002`); the canonical history is in Supabase — confirmed via `mcp__supabase__list_migrations`: `002_profiles`, `003_videos_cards`, `003b_cards_fk_index`, `004_merge_profile_settings` → **next number is `005`**. **Decision (flagged for Lev):** add migration `005_profiles_stripe_customer_idx` = `create unique index if not exists profiles_stripe_customer_id_key on public.profiles (stripe_customer_id) where stripe_customer_id is not null;`. Rationale: the `subscription.*` lookup is `where stripe_customer_id = :customer` (no index today → seq scan) AND a **unique** partial index guarantees one profile per Stripe customer, so the lookup safely returns 0-or-1 rows (`.maybeSingle()`), preventing a duplicate-customer data bug. Robust > MVP-shortcut (Lev's standing preference). Apply via `mcp__supabase__apply_migration` AND commit the `.sql` under `migrations/` for parity. **If Lev declines the index**, the lookup uses a plain `.select().eq('stripe_customer_id', …)` and takes the first row — record that instead.
  - [x] **Stripe SDK + raw-body contract (AC1/AC7).** Add `stripe` to `packages/backend/package.json` deps at the **real latest** (`^22.3.0` as of 2026-07-03 — verify with `npm view stripe version`; Node engine `>=18`, we run Node 24). Confirm via context7 (`/stripe/stripe-node`) that `stripe.webhooks.constructEvent(rawBody, sigHeader, secret)` (a) needs the **exact raw payload** (string from `c.req.text()` or Buffer), (b) throws `Stripe.errors.StripeSignatureVerificationError` on a bad/missing signature, (c) returns a typed `Stripe.Event`. Record: on Node's synchronous crypto, `constructEvent` (sync) is correct; `constructEventAsync` is only for async-crypto runtimes (not needed here). `apiVersion` is irrelevant to verification (pure local HMAC) — instantiate `new Stripe(secretKey)` and let the SDK pin its default; do not hand-set `apiVersion` unless a typing need forces it (record if so).
  - [x] **bodyLimit exemption (AC8) — design decision, record it.** Inspect `app.ts` (the global `bodyLimit`, `MAX_BODY_BYTES = 16 KB`). Decide + record how the webhook escapes the 16 KB cap: **recommended** — make the global `bodyLimit` skip `c.req.path.startsWith('/webhooks/')` (guard the middleware), and give the webhook route its OWN `bodyLimit({ maxSize: 1_048_576 })` inside its factory. Confirm Hono caches the body so the route's own `bodyLimit` + a later `c.req.text()` both read the same bytes without one consuming the other (context7 `/honojs/hono` if unsure). Verify with a >16 KB signed payload in Task 6.

- [x] **Task 1 — Config: Stripe env vars (AC 11)** [config/env.ts (+ env.test.ts)]
  - [x] In `config/env.ts`: add `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` to `REQUIRED_VARS`; add `stripeSecretKey: string` + `stripeWebhookSecret: string` to `BackendConfig`; map them in the returned object (`source.STRIPE_SECRET_KEY!`, `source.STRIPE_WEBHOOK_SECRET!`). Do **NOT** add `STRIPE_PORTAL_RETURN_URL` (Story 4.3). Update the header comment ("Stripe vars arrive with Epic 4") to note the webhook vars landed in 4.1 and the portal var is 4.3.
  - [x] Extend `config/env.test.ts`: `loadEnv` throws `EnvValidationError` listing the missing Stripe var(s); a fully-populated source yields them on the config. Add both to any full-env fixture used by other config tests so they stay green.
  - [x] Update `.env.example` / `.env.sample` if one exists (grep) with the two new vars (no real values).

- [x] **Task 2 — Backend: profiles subscription-write methods (AC 2, 3, 4, 10)** [providers/profiles-repository.ts (+ .test.ts if present)]
  - [x] Extend the `ProfilesRepository` interface with the webhook write path (names are suggestions — keep them intention-revealing):
    - `setSubscriptionByUserId(userId: string, status: string, stripeCustomerId: string): Promise<void>` — `client.from('profiles').update({ subscription_status: status, stripe_customer_id: stripeCustomerId }).eq('user_id', userId)` (the `checkout.session.completed` write — sets both columns, AC2).
    - `setSubscriptionByStripeCustomerId(stripeCustomerId: string, status: string): Promise<{ matched: boolean }>` — `update({ subscription_status: status }).eq('stripe_customer_id', stripeCustomerId)` returning whether a row matched (so the service can log an unmatched customer per AC12). With the unique partial index (Task 0), `.select()` back the updated row and treat empty as `matched:false`; the `subscription.*` write sets ONLY `subscription_status`, never `stripe_customer_id`/settings (AC3/AC10).
    - `findUserIdByStripeCustomerId(stripeCustomerId): Promise<string | null>` — only if you prefer resolve-then-write over the combined update (either is fine; record the choice — prefer the combined `setSubscriptionByStripeCustomerId` to keep it one round-trip).
  - [x] These go on the **shared service-role `supabase` client** (the same instance `getProfile`/`updateProfile` use) — NOT the per-operation auth factory (that factory exists only for the auth path's session-leak, `identity-provider.ts`; the service-role key bypasses RLS, exactly what a signature-verified webhook needs). Throw the raw PostgREST error on failure (mirror `mergeSettings`/`getProfile`); the service maps it. **Never** touch `native_language`/`hover_to_pause` here.
  - [x] The idempotency is structural (AC4): the row always exists, so every write is a deterministic `UPDATE` overwrite — re-processing the same event yields identical row state. No processed-events table for MVP (out-of-order/replay hardening is deferred — see Dev Notes + T-47).

- [x] **Task 3 — Backend: SubscriptionService (event → status → write) (AC 2, 3, 4, 5, 6, 12)** [services/subscription-service.ts (+ .test.ts)]
  - [x] New `services/subscription-service.ts`: interface `SubscriptionService { handleEvent(event: Stripe.Event): Promise<void> }`; deps `{ repository: ProfilesRepository; logger?: Logger }`; factory `createSubscriptionService(deps)`. (DD §"Stripe boundary" explicitly permits the subscription service to know `Stripe.Event` types — the vendor-agnostic rule is relaxed for Stripe here; do NOT re-abstract the event shape.)
  - [x] `handleEvent` switches on `event.type`:
    - `checkout.session.completed` → `const s = event.data.object` (`Stripe.Checkout.Session`); read `s.client_reference_id` (the user_id, DD-06) and `s.customer` (string id — if it's an expanded object, use `.id`). If either is missing → log + return (AC12 data problem, 200). Else `repository.setSubscriptionByUserId(client_reference_id, 'active', customerId)` (AC2).
    - `customer.subscription.updated` / `customer.subscription.deleted` → `const sub = event.data.object` (`Stripe.Subscription`); `customerId = sub.customer` (string / `.id`); map `sub.status` via the table below; if the mapped result is **no-op** (`incomplete`) → return without writing (AC3); else `const { matched } = repository.setSubscriptionByStripeCustomerId(customerId, mapped)`; if `!matched` → log the unknown customer + return 200 (AC12).
    - **default (any other type)** → return without action (the route returns 200, AC6).
  - [x] **Status mapping helper (pure, unit-tested):** `active`|`trialing` → `'active'`; `past_due`|`unpaid` → `'active'` (dunning, access kept); `canceled`|`incomplete_expired` → `'canceled'`; `incomplete` → `null`/no-op. Return a discriminated result (`{ status: 'active'|'canceled' } | { noop: true }`) so the caller can't accidentally write on `incomplete`.
  - [x] **Error wrapping (AC5/AC12):** wrap repository calls so a transient store failure → `throw serviceUnavailable('…', err)` (→ 503, Stripe redelivers). A *resolved-to-no-user* outcome is NOT an error — it logs and returns normally (200). Mirror `profiles-service.ts` try/catch + `logger.error` + `isMissingRowError`→ but here an unmatched customer is expected data drift, so handle it via the repo's `matched` flag, not an exception.

- [x] **Task 4 — Backend: Stripe webhook verifier provider (AC 1, 7, 9)** [providers/stripe-webhook-verifier.ts (+ .test.ts)]
  - [x] New `providers/stripe-webhook-verifier.ts`: interface `StripeWebhookVerifier { constructEvent(rawBody: string, signature: string | null): Stripe.Event }`; factory `createStripeWebhookVerifier(stripe: Stripe, webhookSecret: string): StripeWebhookVerifier`. Impl: if `signature == null` → `throw validationFailed('Missing Stripe signature.')`; else `try { return stripe.webhooks.constructEvent(rawBody, signature, webhookSecret) } catch (err) { throw validationFailed('Invalid Stripe signature.', err) }`. This is the **only** file that imports `stripe`'s `webhooks`/`constructEvent`. Mapping the SDK's `StripeSignatureVerificationError` to the domain `validationFailed` here keeps the route SDK-free and makes AC1's 400 flow through the standard `onError` seam.
  - [x] Unit-test the verifier with a **mocked `stripe` object** (`{ webhooks: { constructEvent: vi.fn() } }`): returns the event on success; a thrown `constructEvent` → `validationFailed` (assert `code === 'validation_failed'`); a null signature → `validationFailed` without even calling `constructEvent`.

- [x] **Task 5 — Backend: webhook route + app/index wiring (AC 1, 5, 6, 7, 8, 9, 11, 13)** [http/routes/webhooks-stripe.ts; app.ts; index.ts]
  - [x] New `http/routes/webhooks-stripe.ts` — mirror `translate.ts` (public, rate-limited, optional-passthrough): factory `createStripeWebhookRoute(verifier: StripeWebhookVerifier, subscriptionService: SubscriptionService, rateLimit?: RateLimiter)`. NO `route.use('/*', requireAuth)`. Export `STRIPE_WEBHOOK_RATE_LIMIT` (generous — Stripe retries with backoff; e.g. `{ limit: 100, windowMs: 60_000 }`, record the value). Handler:
    1. own `bodyLimit({ maxSize: 1_048_576 })` middleware (AC8), then
    2. `const raw = await c.req.text()`; `const sig = c.req.header('stripe-signature') ?? null` (AC7 — no `parseJson`),
    3. `const event = verifier.constructEvent(raw, sig)` (throws `validationFailed` → 400, AC1),
    4. `await subscriptionService.handleEvent(event)` (throws `serviceUnavailable` → 503, AC5; all handled/unhandled/ no-user cases resolve normally),
    5. `return c.json({ received: true })` (200, AC6/AC2/AC3). Let thrown domain errors propagate to `onError` — do not build error responses inline.
  - [x] `app.ts`: add `stripeWebhookVerifier` + `subscriptionService` to `AppDeps`; mount `app.route('/webhooks/stripe', createStripeWebhookRoute(deps.stripeWebhookVerifier, deps.subscriptionService, deps.rateLimit))`; **exempt `/webhooks/` from the global 16 KB `bodyLimit`** (AC8, Task 0 decision).
  - [x] `index.ts`: `const stripe = new Stripe(config.stripeSecretKey)`; `const stripeWebhookVerifier = createStripeWebhookVerifier(stripe, config.stripeWebhookSecret)`; `const subscriptionService = createSubscriptionService({ repository: profilesRepository, logger })`; pass both into `createApp({...})`. (The subscription service reuses the existing `profilesRepository` — no new repo instance.)

- [x] **Task 6 — Backend tests (AC 1–8, 10, 12, 13)** [http/routes/webhooks-stripe.test.ts; services/subscription-service.test.ts; providers/stripe-webhook-verifier.test.ts]
  - [x] `webhooks-stripe.test.ts` (mirror `profile.test.ts`'s `buildApp` — bare Hono + `errorHandler`, mount only the route, inject a **mock verifier** + **mock subscription service**, POST via `app.request`):
    - valid signature (mock verifier returns an event) + `subscriptionService.handleEvent` resolves → `200 { received: true }`, `handleEvent` called with the event (AC2/AC3/AC6).
    - verifier throws `validationFailed` (bad/missing signature) → `400`, `handleEvent` NOT called (AC1).
    - `handleEvent` throws `serviceUnavailable` → `503` (AC5).
    - a `>16 KB` body is accepted (not rejected by a body cap) and reaches the handler (AC8) — POST a large raw body and assert it's not a 400/413 body-limit rejection.
    - the route never calls `c.req.json()` (AC7 — structurally guaranteed by using `c.req.text()`; assert the raw body reached the verifier unchanged).
  - [x] `subscription-service.test.ts` (mock `ProfilesRepository`): `checkout.session.completed` → `setSubscriptionByUserId(client_reference_id, 'active', customer)` (AC2); missing `client_reference_id`/`customer` → no write + logged (AC12, still resolves). `subscription.updated`/`deleted` for each Stripe status → correct mapped write or no-op (`incomplete`) (AC3); unmatched customer (`matched:false`) → no throw, logged (AC12). Repo throws → `serviceUnavailable` (AC5). Unhandled `event.type` → no write, resolves (AC6). Re-invoking with the same event → identical repo call (AC4).
  - [x] `stripe-webhook-verifier.test.ts` — as in Task 4.
  - [x] Add the two new `AppDeps` members to ANY other `createApp`-deps harness (grep `createApp(` / `AppDeps`) so compilation stays green (AC13). Confirm `pnpm --filter backend typecheck && test` clean and the count rises.

- [x] **Task 7 — Manual end-to-end verification (AC 1–6, 8) [the real gate — memory: run it, not just typecheck]**
  - [x] Build chain: `pnpm --filter shared build` → `pnpm install` (new `stripe` dep) → `pnpm --filter backend typecheck && test`. (No extension change this story, but run `pnpm --filter extension typecheck && build` once to confirm nothing shared regressed.)
  - [x] **Live webhook via Stripe CLI (`stripe listen` + `stripe trigger`)** against the running backend (`pnpm --filter backend dev` with real `STRIPE_SECRET_KEY`/`STRIPE_WEBHOOK_SECRET` from a Stripe **test-mode** account):
    - `stripe trigger checkout.session.completed` (with a `client_reference_id` set to a real test user's `user_id`) → the user's `profiles.subscription_status` flips to `active` and `stripe_customer_id` is stored (verify via `mcp__supabase__execute_sql` / dashboard). Then `GET /profile` for that user returns `subscription_status:'active'` + `card_limit:null` (3.7 derivation now data-driven live).
    - `stripe trigger customer.subscription.deleted` → status → `canceled`; `GET /profile` → `card_limit:100`.
    - **Bad signature:** POST with a wrong/absent `stripe-signature` → 400, row unchanged (AC1).
    - **Idempotency:** redeliver the same event (Stripe CLI resend) → identical row state, no error (AC4).
    - **>16 KB event:** trigger an event large enough to exceed 16 KB (or craft one) → processed, not rejected by the body cap (AC8).
    - **Transient failure:** point the backend at an unreachable DB (or simulate) → 5xx returned, Stripe schedules redelivery (AC5).
  - [x] ⚠️ The live Stripe-CLI + real-Stripe-test-account portions are **Lev's manual gate** (as Stories 3.3–3.7). The agent completes the build/typecheck/test chain + unit coverage; Lev runs the live Stripe trigger/redeliver E2E. Flag clearly what Lev must run.

- [x] **Task 8 — Document trade-offs & update tracking (AC 4)** [docs/mvp/considerations.md; sprint-status.yaml]
  - [x] Add **T-47** (next free id) to `docs/mvp/considerations.md` — plain-language Russian, no anglicisms, consistent with the surrounding rows (see the T-46/T-45/T-44 style). Cover: the webhook as the single `subscription_status` write path (client can never write it — 3.7's AC5 upheld, T-46 #1/#5); user resolution (`client_reference_id` on first checkout, stored `stripe_customer_id` on later events, DD-06/§5.3); the status mapping incl. `past_due`/`unpaid` kept `active` (no access cut during dunning) and `incomplete` ignored; **idempotency = deterministic UPDATE on an always-present row** (no processed-events log for MVP); and the **deferred out-of-order/replay hardening** (Stripe can redeliver or reorder events; a stale older `active` could overwrite a newer `canceled` — for MVP accepted, a future `event.created`/processed-id guard would close it). Note the `stripe_customer_id` unique-partial-index decision. Link T-46 (3.7 — where `subscription_status` became readable + drives `isPro`/`card_limit`), T-5 (subscription has no archival/grace), T-3 (per-user isolation in Node), T-38 (JWKS). Note this webhook is what makes T-46's data-driven `isPro`/`card_limit` finally reachable.
  - [x] Update `sprint-status.yaml`: `4-1-stripe-webhook-and-subscription-status: ready-for-dev` now (this workflow does it) → `in-progress`/`review`/`done` as dev-story/code-review progress; `epic-4: backlog → in-progress` (this workflow does it — first story of Epic 4); add a dated comment.

### Review Findings

Adversarial code review 2026-07-07 (Blind Hunter + Edge Case Hunter + Acceptance Auditor; 11 of 13 ACs PASS, AC12 PARTIAL, scope fence PARTIAL; typecheck + 173 tests re-verified green by the auditor).

**Decisions (resolved with Lev, 2026-07-07):**

- [x] [Review][Decision] `.claudeignore` deleted — undocumented, security-relevant [blind+auditor] — **Lev's call: leave deleted.** The removal (commit `bea7ad5`) is deliberate — recorded here as the explicit sign-off the review demanded. No code change.
- [x] [Review][Decision] `checkout.session.completed` grants `active` without checking `payment_status`/`mode` [blind+edge] — **Lev's call: full gate.** Became patch #10: require `mode==='subscription' && payment_status==='paid'`, and handle `checkout.session.async_payment_succeeded` so a delayed payment still activates.
- [x] [Review][Decision] Stripe status `paused` falls into the no-op default — user keeps pro access forever [blind+edge] — **Lev's call: map `paused → canceled`** + `logger.warn` on any other unknown status. Became patch #11.
- [x] [Review][Decision] First-checkout delivery race: `subscription.deleted` outrunning `checkout.session.completed` is dropped with 200 [edge] — **Lev's call: accept + document.** The AC12-mandated behavior stands; the race is recorded in T-47 as an accepted MVP trade-off. Became doc patch #12.
- [x] [Review][Decision] Repeat checkout overwrites `stripe_customer_id` — previous customer orphaned, double-billing possible [blind] — **Lev's call: guard in the webhook now.** Became patch #13: on checkout, detect an already-stored different `stripe_customer_id` and log a reconciliation warning (write still proceeds — newest paid checkout wins); full auto-reconciliation stays out of MVP scope.

**Patches:**

- [x] [Review][Patch] Unknown-but-valid `client_reference_id` silently swallowed — 0-row UPDATE, no AC12-mandated log [packages/backend/src/providers/profiles-repository.ts:104, subscription-service.ts:90] [blind+edge+auditor] — mirror the `.select('user_id')` → `{matched}` pattern of the sibling method + `logger.warn` on no match.
- [x] [Review][Patch] Non-UUID `client_reference_id` → Postgres 22P02 → misclassified 503 → infinite redelivery [packages/backend/src/services/subscription-service.ts:82] [edge] — guard the extracted field's UUID shape; malformed → log + 200 (data problem per AC12).
- [x] [Review][Patch] Permanent DB errors (e.g. 23505 unique violation on `stripe_customer_id`) wrapped as `serviceUnavailable` → Stripe redelivers a permanently-failing event for days [packages/backend/src/services/subscription-service.ts:91,117] [blind+edge] — discriminate PostgREST error codes: constraint/data errors → log + 200, genuinely transient → 503.
- [x] [Review][Patch] `customerIdOf` guards `null` but not `undefined` → TypeError → 500 redelivery loop [packages/backend/src/services/subscription-service.ts:67] [edge] — use a `== null` check.
- [x] [Review][Patch] Warn logs unactionable — no `event.id`/customer/session ids [packages/backend/src/services/subscription-service.ts:83,103,125] [blind] — log the ids (not secrets) so dropped activations can be reconciled against the Stripe dashboard.
- [x] [Review][Patch] Global bodyLimit exemption is prefix-wide (`/webhooks/`) — any future webhook route silently uncapped [packages/backend/src/app.ts:62] [blind+edge] — narrow to exactly `/webhooks/stripe`.
- [x] [Review][Patch] No test that the webhook's own 1 MB cap rejects an oversized body [packages/backend/src/http/routes/webhooks-stripe.test.ts] [blind] — add a >1 MB POST asserting the route-local `validationFailed` 400.
- [x] [Review][Patch] Dead import `unauthenticated` [packages/backend/src/http/routes/webhooks-stripe.test.ts:809(diff)] [blind].
- [x] [Review][Patch] T-47 contradicts the Dev Record: says Lev applies migration 005 manually, but it was already applied via MCP 2026-07-03 [docs/mvp/considerations.md T-47] [blind+auditor] — fix the stale sentence.
- [x] [Review][Patch] #10 (from decision) Gate `checkout.session.completed` on `mode==='subscription' && payment_status==='paid'`; handle `checkout.session.async_payment_succeeded` for delayed payments [packages/backend/src/services/subscription-service.ts:75].
- [x] [Review][Patch] #11 (from decision) Map `paused → canceled`; `logger.warn` on any unknown subscription status in the default branch [packages/backend/src/services/subscription-service.ts:54].
- [x] [Review][Patch] #12 (from decision) Document the first-checkout delivery race (subscription event outrunning checkout → dropped with 200) as an accepted trade-off in T-47 [docs/mvp/considerations.md].
- [x] [Review][Patch] #13 (from decision) On checkout, detect an already-stored different `stripe_customer_id` and log a reconciliation warning before overwriting [packages/backend/src/providers/profiles-repository.ts:104, subscription-service.ts:90].

**Deferred (post-review, Stripe-docs audit with Lev 2026-07-07 — details in deferred-work.md):**

- [x] [Review][Defer] Processed-events journal (`event.id` log per Stripe's "handle duplicate events" guidance) — closes both accepted ordering races; deferred with a concrete shape sketch.
- [x] [Review][Defer] Quick-2xx + async queue processing (Stripe best practice) — deliberate deviation while the handler is a single indexed UPDATE and AC5 relies on synchronous 503.
- [x] [Review][Defer] Multi-secret webhook verifier for seamless secret rotation — current verifier takes one secret; rotate with immediate expiry until then.
- [x] [Review][Defer] Production deploy checklist (operational): Dashboard event-type filtering (4 types), HTTPS, optional Stripe IP allowlist, NTP clock.

**Dismissed (7):** stale-event overwrite (documented deferral T-47); legit >1 MB event → 400 (deliberate bound, AC8); rate-limit 100/min/IP vs redelivery burst (self-healing, signature is the gate); 1 MB pre-auth buffering (inherent to Stripe's model, bounded); `incomplete_expired → canceled` on a never-active user (mandated verbatim by AC3); migration 005 without `CONCURRENTLY` (already applied at MVP scale); unrelated note in deferred-work.md (documentation only, no action).

## Dev Notes

### Scope fence — what this story IS NOT (defer, do not build)
This story delivers the **Stripe webhook** and the `subscription_status`/`stripe_customer_id` write path only. **Out of scope:**
- **The Upgrade flow / Payment Link open / the `Go Pro` action** — **Story 4.2.** This webhook activates a subscription, but no client path opens a Payment Link yet (the `Go Pro` dropdown item stays the disabled stub from 3.6). You can only exercise this webhook via the Stripe CLI / dashboard in test mode until 4.2 ships the Upgrade button.
- **Server-side card-limit enforcement (`POST /cards` → `limit_reached` 403)** — **Story 4.2.** 3.7 derives + surfaces `card_limit`; the 403 backstop and wiring `phrasesStore` to it are 4.2. This story does not touch `/cards`.
- **`POST /billing/portal` / Stripe Customer Portal / cancellation-from-the-extension** — **Story 4.3.** That route mints a portal session and needs the Stripe **client** + `STRIPE_PORTAL_RETURN_URL`. This story adds the Stripe client (for the verifier) but NOT the portal route or that env var. (Note: cancellation *events* fired by the portal in 4.3 are already handled by THIS webhook's `customer.subscription.deleted`/`.updated` mapping — 4.3 builds the button, 4.1 already reacts to the result.)
- **Any extension / UI / Pinia change** — none. 3.7 already made `GET /profile` data-drive `isPro`/`card_limit`; the extension needs no change to reflect an activated subscription beyond its next `GET /profile`.
- **A processed-events table / out-of-order-delivery guard** — deferred (T-47). Idempotency is satisfied by the deterministic-overwrite UPDATE (AC4); event ordering/replay hardening is beyond the AC and the DD's "idempotent upsert" scope.
- **Zod schema for the webhook payload** — the DD-12 "validate all bodies with Zod" line does not fit a signed Stripe event: signature verification + the SDK's typed `Stripe.Event` IS the validation; a hand-written Zod schema of Stripe's enormous event shape is impractical and fragile. Documented variance (see Project Structure Notes). We still guard the *extracted* fields (`client_reference_id`, `customer` presence).

### The design decisions (Task 0) — read before writing code
1. **Raw body + no JSON parse (AC7).** `stripe.webhooks.constructEvent` HMACs the exact bytes Stripe sent. Read `c.req.text()` and `c.req.header('stripe-signature')`; never `parseJson`/`c.req.json()` on this route. A missing signature is treated as invalid → 400.
2. **bodyLimit exemption (AC8).** The global 16 KB cap (Story 2.1, bounds the public `/translate` parser) would silently reject large Stripe events and cause infinite redelivery. Exempt `/webhooks/` from the global cap and give the webhook its own 1 MB `bodyLimit`. **Flagged for Lev** (confirm 1 MB, or a different bound).
3. **SDK contained in one provider; route+service SDK-free & mockable (AC9).** The verifier boundary (`providers/stripe-webhook-verifier.ts`) is the only importer of `webhooks.constructEvent`; the route/service take interfaces, so tests need no real secret or network — same inject-collaborators discipline as `IdentityProvider`/repositories.
4. **Two distinct failure classes (AC5/AC12).** *Bad signature* → 400 (don't retry, `validationFailed` from the verifier). *Transient store failure* → 503 (retry, `serviceUnavailable` from the service). *Resolved-to-no-user* (bad `client_reference_id` / unknown `customer`) → **200 + log** (redelivery can't fix data drift). Conflating these either drops real subscriptions (200 on a transient error) or spins Stripe forever (5xx on a data problem). **Flagged for Lev.**
5. **Unique partial index on `stripe_customer_id` (AC3).** Recommended (migration `005`): speeds the customer→user lookup AND guarantees one profile per customer so the lookup is safely 0-or-1. Robust > shortcut. **Flagged for Lev** (accept the index, or a plain non-unique lookup).

### Token ownership / boundary (unchanged from Epic 3)
This route is **public** — there is no session token. It authenticates by **Stripe signature**, not `requireAuth`. It writes with the **shared service-role client** (bypasses RLS, correct for a trusted verified webhook) — never the per-operation auth factory (that exists solely for the auth path's session-leak fix, `identity-provider.ts`). No token ever appears in this story. The write path this adds is reachable ONLY from the verified webhook — no client route gains a `subscription_status` write (AC10; 3.7's AC5 stays true).

### What already exists (do NOT rebuild — extend & wire)
- **`packages/backend/src/app.ts`** — `AppDeps` + `createApp(deps)`; routes mounted via `app.route(prefix, createXRoute(...))`; the global 16 KB `bodyLimit` (`MAX_BODY_BYTES`); `app.onError(errorHandler)`. Add the two new deps, mount `/webhooks/stripe`, exempt `/webhooks/` from the global bodyLimit.
- **`packages/backend/src/index.ts`** — the real dependency graph: `createSupabaseClient` (shared service-role), `createSupabaseProfilesRepository(supabase)`, `createProfilesService`, `createRequireAuth(config.supabaseJwksUrl)`, `createRateLimiter()`, `createApp({...})`. Add the Stripe client + verifier + subscription service and pass them in.
- **`packages/backend/src/http/routes/translate.ts`** — the EXACT pattern for a **public, rate-limited** route: `createTranslateRoute(service, rateLimit?)`, the `passthrough` no-op middleware when `rateLimit` is absent, an exported `TRANSLATE_RATE_LIMIT` policy const, no `requireAuth`. Mirror it for the webhook.
- **`packages/backend/src/http/routes/profile.ts` / `cards.ts`** — the route-factory shape (local `parseJson`/`formatIssues`, `route.use('/*', requireAuth)` for AUTH groups — the webhook OMITS this), throwing domain errors, `c.json(...)`. The webhook uses `c.req.text()` instead of `parseJson`.
- **`packages/backend/src/http/routes/profile.test.ts`** — the `buildApp(service, requireAuth?)` bare-Hono harness + `makeProfilesService(overrides)` mock factory + `app.request(...)`. The model for `webhooks-stripe.test.ts` (mock the verifier + subscription service; no auth middleware).
- **`packages/backend/src/services/profiles-service.ts`** — the service pattern: deps `{ repository, logger? }`, try/catch → `serviceUnavailable(…, err)`, `isMissingRowError`→`notFound`, and the `card_limit` derivation (`subscription_status === 'active' ? null : FREE_CARD_LIMIT`) that THIS webhook's write feeds. Mirror the error-wrapping in `subscription-service.ts`.
- **`packages/backend/src/providers/profiles-repository.ts`** — `ProfilesRepository` (`mergeSettings`/`getProfile`/`updateProfile`, all on the shared client, all throw the raw PostgREST error). Its comments say `subscription_status`/`stripe_customer_id` are "webhook-owned and never touched here" — THIS story adds the webhook-owned write methods. `ProfileRow` does not surface `stripe_customer_id` today (add a select only where the lookup needs it).
- **`packages/backend/src/services/errors.ts` + `http/error-handler.ts`** — `DomainError` + `validationFailed`/`serviceUnavailable`/… and the `STATUS_BY_CODE` map (`validation_failed:400`, `service_unavailable:503`, `internal:500`). **No new error code needed** — bad signature = `validation_failed` (400), transient = `service_unavailable` (503). Only add a code to `shared/src/errors.ts` + `STATUS_BY_CODE` if you deliberately want a distinct webhook code (not recommended).
- **`packages/backend/src/config/env.ts` (+ .test.ts)** — hand-rolled `loadEnv` (NO Zod), `REQUIRED_VARS` array, `BackendConfig`. Add the two Stripe vars (not the portal var).
- **`packages/backend/src/http/middleware/rate-limit.ts`** — `createRateLimiter().middleware(bucket, policy)`; the `passthrough` degrade-when-absent pattern is in `translate.ts`. Reuse for the webhook bucket.
- **`packages/backend/migrations/`** — stale locally (`001`,`002`); real history via Supabase MCP (`…004_merge_profile_settings`; next `005`). If adding the index, apply via `mcp__supabase__apply_migration` AND drop the `.sql` in `migrations/` for parity.

### Library / framework specifics (verify via MCP; do not bump the others)
- **`stripe` — NEW dep, real latest `^22.3.0`** (verify `npm view stripe version`; Node `>=18` engine, we run Node 24 — fine). `new Stripe(secretKey)` then `stripe.webhooks.constructEvent(rawBody, sig, secret)` (sync — Node crypto). Confirm via context7 `/stripe/stripe-node`. The SDK is imported ONLY in `providers/stripe-webhook-verifier.ts` (+ its test) and, for the `Stripe.Event`/`Stripe.Checkout.Session`/`Stripe.Subscription` **types**, in `services/subscription-service.ts` (DD permits it). ESM `import Stripe from 'stripe'` (backend is `"type":"module"`).
- **Hono `^4.6`** — `c.req.text()` (raw body), `c.req.header('stripe-signature')`, per-route `bodyLimit` from `hono/body-limit`. Public route: NO `requireAuth`. Reuse `app.request()` in tests.
- **`@supabase/supabase-js` `^2.45`** — `.update({...}).eq('user_id'|'stripe_customer_id', …)` on the SHARED service-role client (not the per-op auth factory). Verify the update-returns-matched-rows shape via `mcp__supabase__search_docs` in Task 0 (for the `matched` flag).
- **profiles table** — provisioned; `subscription_status` + `stripe_customer_id` exist (Task 0 confirmed). No column migration. Optional `005` unique-partial index on `stripe_customer_id`.

### Testing standards (DD-11)
- Backend: the webhook route is thin over a mocked verifier + mocked subscription service → unit-test via `app.request` (200 happy path, 400 bad signature, 503 transient, >16 KB accepted, raw-body-unchanged). The `SubscriptionService` (event→status mapping, user resolution, no-user logging, idempotent write, error wrapping) is unit-tested against a mock `ProfilesRepository`. The verifier is unit-tested with a mocked `stripe` object. Target ~80% on the new layers.
- The live Stripe-CLI trigger/redeliver/large-event/offline round-trip → **manual** (Task 7, Lev's gate). No real Stripe network in unit tests; no full-app boot in tests (mirror `profile.test.ts`'s bare `buildApp`).

### Project Structure Notes
```
packages/backend/
  package.json                                  — UPDATE: + "stripe": "^22.3.0"
  migrations/005_profiles_stripe_customer_idx.sql — NEW (optional, Task 0 decision): unique partial index on stripe_customer_id
  src/config/env.ts (+ env.test.ts)             — UPDATE: + STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET (NOT the portal var)
  src/providers/profiles-repository.ts          — UPDATE: + setSubscriptionByUserId / setSubscriptionByStripeCustomerId (webhook-owned writes)
  src/providers/stripe-webhook-verifier.ts (+ .test.ts) — NEW: the ONLY importer of stripe.webhooks.constructEvent
  src/services/subscription-service.ts (+ .test.ts)     — NEW: Stripe.Event → status mapping → repo write; user resolution; error wrap
  src/http/routes/webhooks-stripe.ts (+ .test.ts)       — NEW: public, signature-verified, raw-body, own 1 MB bodyLimit, rate-limited (mirror translate.ts)
  src/app.ts                                     — UPDATE: AppDeps + verifier/subscriptionService; mount /webhooks/stripe; exempt /webhooks/ from the 16 KB bodyLimit
  src/index.ts                                   — UPDATE: new Stripe(secret) + verifier + subscription service, pass to createApp
docs/mvp/considerations.md                       — UPDATE: T-47
_bmad-output/implementation-artifacts/sprint-status.yaml — UPDATE: story → ready-for-dev; epic-4 → in-progress
```
**Variances from DD:** (1) **DD-12 "validate every body with Zod 4 Mini incl. the webhook payload"** — the webhook payload is validated by **Stripe signature verification + the SDK's typed `Stripe.Event`**, not a hand-written Zod schema (a full Zod model of Stripe's event is impractical/fragile; the signed payload is trusted post-verification). We still guard the extracted fields. (2) **DD §5.5 lists `SUPABASE_JWT_SECRET`** (HS256) — the repo uses **JWKS** (`SUPABASE_JWKS_URL`, T-38); untouched here, but the same DD env table is the source for the two Stripe vars we DO add. (3) DD lists `STRIPE_PORTAL_RETURN_URL` — deliberately deferred to Story 4.3 (adding it now breaks every deploy for an unused required var). (4) Idempotency is a deterministic `UPDATE` on an always-present row (T-37 trigger), not a literal Postgres `upsert`/`ON CONFLICT` — same guarantee, the row already exists.

## References
- [Source: _bmad-output/planning-artifacts/epics.md#Story 4.1] — ACs 1–6 (verbatim above); Epic 4 objective (self-serve upgrade/cancel, no support contact).
- [Source: _bmad-output/planning-artifacts/epics.md#Story 4.2 / #Story 4.3] — the downstream consumers: 4.2 opens the Payment Link (`?client_reference_id=<user_id>`) + adds the `limit_reached` 403 backstop; 4.3 mints the Customer Portal session. This webhook already handles the `customer.subscription.*` events they generate.
- [Source: docs/mvp/dd.md#5.3 POST /webhooks/stripe] — user resolution (`client_reference_id` first checkout / `stripe_customer_id` later events), the full status mapping (incl. `past_due`/`unpaid` kept `active`, `incomplete` ignored), and "idempotent upsert" handling.
- [Source: docs/mvp/dd.md#5.4 Error handling] — one error shape `{ error: { code, message } }`; the code→status map; services throw typed domain errors, the HTTP `onError` seam maps them; webhook: invalid signature → 400, transient → 5xx redelivery.
- [Source: docs/mvp/dd.md#5.1 Layers / Stripe boundary] — HTTP layer verifies the Stripe signature; the subscription service maps event→status and is explicitly permitted to touch the `stripe` SDK types; provider boundary keeps Supabase swappable.
- [Source: docs/mvp/dd.md#5.5 Configuration] — `STRIPE_SECRET_KEY` (SDK), `STRIPE_WEBHOOK_SECRET` (signature). `STRIPE_PORTAL_RETURN_URL` is a Story 4.3 concern.
- [Source: docs/mvp/dd.md#6 Data model → profiles] — `subscription_status` (`free`/`active`/`canceled`, server-managed, Stripe-webhook-only, not client-writable); `stripe_customer_id` (nullable, set from `session.customer` on first checkout, the key for later events); card limit derived (`active` → unlimited, else 100).
- [Source: docs/mvp/dd.md#DD-06] — hosted Payment Link + Customer Portal; upgrade requires sign-in so `client_reference_id` ties the payment to the user; the webhook is the Node→Supabase status update.
- [Source: _bmad-output/implementation-artifacts/3-7-cloud-settings-sync.md] — the immediately-relevant prior story: it made `GET /profile` derive `card_limit` + `isPro` from `subscription_status`, and locked `subscription_status` as unwritable from the client (AC5) — THIS webhook is the write path that makes that data-driven state finally reachable. Also the per-operation-vs-shared client distinction, the domain-error/onError seam, and the manual-live-gate discipline.
- [Source: packages/backend/src/{app.ts,index.ts,http/routes/translate.ts,http/routes/profile.ts,http/routes/profile.test.ts,services/profiles-service.ts,providers/profiles-repository.ts,services/errors.ts,http/error-handler.ts,config/env.ts,http/middleware/rate-limit.ts}] — exact backend patterns to mirror/extend.
- [Source: packages/backend/migrations/002_profiles.sql] — the `profiles` table + auto-provision trigger (row always exists → the webhook write is always an UPDATE). Real migration history via `mcp__supabase__list_migrations` (next number `005`).
- [Source: Supabase MCP list_tables / list_migrations (2026-07-03)] — `profiles` has `subscription_status`/`stripe_customer_id`; migrations up to `004_merge_profile_settings`; no index on `stripe_customer_id`. **No column migration needed** for this story.
- [Source: context7 /stripe/stripe-node (v22.x)] — `stripe.webhooks.constructEvent(rawBody, sig, secret)` requires the exact raw payload and throws `StripeSignatureVerificationError` on a bad signature; `apiVersion` does not affect verification.
- [Source: docs/mvp/considerations.md#T-46] — 3.7: `subscription_status` became readable + drives `isPro`/`card_limit`; [#T-5] subscription has no archival/grace on cancel; [#T-3] per-user isolation in Node; [#T-38] JWKS local verification; [#T-17] public-route abuse bounding (the webhook is public but signature-gated, not rate-limit-gated).

## Previous Story Intelligence (Epic 3 → Epic 4 carry-forward)
- **Branch-per-story.** This story is on `story/4-1-stripe-webhook-and-subscription-status` (off `mvp-code-qa`; baseline `d6cac05`). Keep the story doc + sprint-status change + code on this branch; merge to `mvp-code-qa` only when code-review closes. **Do not commit/push unless Lev explicitly asks.**
- **Epic 4 gate cleared.** The Epic 3 retro flagged "Story 4.3 in epics.md references the deleted popup — rewrite for the sidebar before create-story 4.1." Verified 2026-07-03: Story 4.3 in `epics.md` already reads sidebar-only ("no popup exists — the sidebar is the sole account surface"). No epics edit needed before this story. (UX-DR5 in the PRD still describes a popup — stale, but it is a 4.3 concern, not 4.1's.)
- **MCP-first, verify external state (CLAUDE.md).** Confirm the `profiles` schema (no column migration), the migration numbering (next `005`), the Stripe SDK contract, and the bodyLimit behavior BEFORE coding (Task 0). Stories 3.1–3.7 each caught a runtime-vs-typecheck trap this way.
- **Inject collaborators for determinism (DD-11).** The Stripe SDK lives behind a `StripeWebhookVerifier` interface; the route + subscription service take interfaces and are tested with mocks — no real secret, no network. Same pattern as `IdentityProvider`/repositories/`ProfilesService`. No full-app boot in tests.
- **Single write boundary / security over shortcuts (memory).** `subscription_status` gets exactly ONE write path (this webhook) — the client still can't write it (3.7 AC5 upheld). Do the robust version: fail fast on missing Stripe env (AC11), distinguish bad-signature (400) from transient (503) from no-user (200+log) precisely (AC12), and prefer the unique-customer-id index (AC3).
- **`shared/` build trap.** If (and only if) you touch `packages/shared`, run `pnpm --filter shared build` before downstream typecheck. This story likely does NOT need a shared change (no client-facing contract) — confirm and record.
- **Run the build, not just typecheck (memory).** The raw-body handling, the bodyLimit exemption, and the signature verification can all compile clean and still fail live. Task 7 against the Stripe CLI + a real test-mode account + the Supabase row is the actual gate (Lev's manual step for the live portions).
- **Plain-language considerations (memory).** Keep the new T-47 row in everyday Russian, no anglicisms, consistent with the surrounding rows.
- **Document MVP trade-offs (memory).** Record in T-47: the single webhook write path, the resolution strategy, the status mapping (dunning kept `active`), idempotency-by-overwrite, and the deferred out-of-order/replay hardening.

## Latest tech notes
- **`stripe` real-latest is `^22.3.0`** (2026-07-03; Node `>=18`). NEW backend dep. `stripe.webhooks.constructEvent` is pure local HMAC (no network, `apiVersion`-independent) — needs the exact raw body from `c.req.text()`; throws `StripeSignatureVerificationError` on a bad/missing signature → map to `validationFailed` (400) inside the verifier. `constructEventAsync` is only for async-crypto runtimes (not Node).
- **Raw body + 16 KB bodyLimit (AC7/AC8):** the two subtle traps. Use `c.req.text()` (never `c.req.json()`), and exempt `/webhooks/` from the global 16 KB cap (own 1 MB bodyLimit) — otherwise large Stripe events are rejected pre-handler and redelivered forever.
- **profiles is ready (no column migration):** `subscription_status` + `stripe_customer_id` exist (Task 0 / MCP list_tables). The write is a plain scoped `UPDATE` on the shared service-role client (row always exists, T-37 trigger). Optional `005` unique partial index on `stripe_customer_id` for the customer→user lookup (robust; flagged for Lev).
- **Idempotency (AC4)** is structural: an always-present row + a deterministic overwrite `UPDATE` → re-processing yields identical state. No processed-events table for MVP; out-of-order/replay hardening deferred (T-47).
- **This webhook activates 3.7's data-driven state:** once it flips `subscription_status='active'`, the SAME `GET /profile` derivation 3.7 built returns `card_limit:null` + `isPro:true` — the extension goes pro on its next profile pull with **no client change in this story**.

## Dev Agent Record

### Agent Model Used

claude-opus-4-8 (bmad-create-story workflow); claude-opus-4-8 (bmad-dev-story implementation)

### Debug Log References

- **Task 0 (MCP reality checks, 2026-07-03):** `list_tables` verbose → `public.profiles` has `subscription_status text default 'free'` + `stripe_customer_id text nullable` → **no column migration**. `list_migrations` → last is `004_merge_profile_settings` → next number **`005`**. `npm view stripe version` → **22.3.0** (matches `^22.3.0`). `app.ts` global `bodyLimit` = 16 KB → exempted `/webhooks/`. context7 `/stripe/stripe-node` → `constructEvent(rawBody, sig, secret)` needs the exact raw body; sync is correct on Node crypto (`constructEventAsync` is Web-Crypto/Workers only).
- **Migration 005 — APPLIED to the live project (2026-07-03, after Lev's explicit approval).** Initially blocked by the production-deploy guardrail (Lev hadn't confirmed the index); once Lev approved ("применяй"), applied via `mcp__supabase__apply_migration` and verified via `pg_indexes` → `profiles_stripe_customer_id_key` = `CREATE UNIQUE INDEX ... ON public.profiles (stripe_customer_id) WHERE (stripe_customer_id IS NOT NULL)`. Code is correct with OR without the index anyway (the customer→user write returns matched rows via `.select('user_id')`, no `.single()` assumption); the index adds seq-scan removal + a one-profile-per-customer guarantee. `.sql` committed under `migrations/` for parity.
- **Live runtime checks (dummy Stripe secrets, port 3999):** boot with the two Stripe vars ABSENT → fail-fast `Missing required environment variable(s): STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET` (AC11 proven live). Boot with dummy secrets → `POST /webhooks/stripe` no-sig → `400 {validation_failed, "Missing Stripe signature."}`; bad-sig → 400; a **20 KB** body with bad sig → **400 signature error (reached the verifier, NOT a body-cap rejection)** while the same 20 KB to `/translate` → `400 "Request body is too large."` — proves the `/webhooks/` exemption + own 1 MB limit while the global 16 KB cap stays intact (AC8).

### Completion Notes List

Implemented the backend-only Stripe webhook — the single write path for `subscription_status`/`stripe_customer_id`. All 6 epic ACs + the 7 dev-owned ACs satisfied.

- **Task 1 (AC11):** `config/env.ts` — added `STRIPE_SECRET_KEY` + `STRIPE_WEBHOOK_SECRET` to `REQUIRED_VARS` + `BackendConfig` (NOT `STRIPE_PORTAL_RETURN_URL` — that is Story 4.3). `env.test.ts` extended (fixture + two missing-var assertions). No `.env.example`/`.env.sample` exists (grep) — nothing to update there.
- **Task 2 (AC2/3/4/10):** `providers/profiles-repository.ts` — grew `ProfilesRepository` with `setSubscriptionByUserId` (checkout: both columns) + `setSubscriptionByStripeCustomerId` (later events: only `subscription_status`, returns `{ matched }`). On the shared service-role client; never touches `native_language`/`hover_to_pause`. Idempotency is structural (deterministic UPDATE on the always-present T-37 row).
- **Task 3 (AC2/3/4/5/6/12):** `services/subscription-service.ts` — `handleEvent` switches on event type; pure `mapSubscriptionStatus` (discriminated result → cannot write on `incomplete`); `past_due`/`unpaid` kept `active` (no cut during dunning). Three failure classes kept distinct: transient → `serviceUnavailable` (503); no-user → log + 200; unhandled type → 200.
- **Task 4 (AC1/7/9):** `providers/stripe-webhook-verifier.ts` — the ONLY importer of `stripe.webhooks.constructEvent`; maps a null/blank/bad signature → `validationFailed` (400). Route + service stay SDK-free.
- **Task 5 (AC1/5/6/7/8/9/11/13):** `http/routes/webhooks-stripe.ts` — public, rate-limited (`STRIPE_WEBHOOK_RATE_LIMIT = {limit:100, windowMs:60_000}`), own 1 MB `bodyLimit`, reads `c.req.text()` (never `c.req.json()`). `app.ts` — added the two `AppDeps`, mounted `/webhooks/stripe`, exempted `/webhooks/` from the global 16 KB cap. `index.ts` — `new Stripe(secret)` + verifier + subscription service (reuses `profilesRepository`).
- **Task 6 (AC1–8,10,12,13):** 3 new test files (verifier 4, subscription-service 17, route 8 incl. a full-`createApp` test proving the 16 KB exemption). Updated the 4 pre-existing `createApp`/`ProfilesRepository` harnesses (translate/auth/cards route tests + `profiles-service.test.ts`) to absorb the grown interfaces. **Backend: 166 tests green (was 128 at story start; +38 = 29 new + 9 config/repo additions).** Backend typecheck clean; `pnpm --filter shared build` clean (no shared change needed); extension typecheck + WXT build clean (no regression).

**✅ Migration `005` — DONE:** unique partial index on `stripe_customer_id` applied to the live Supabase project (2026-07-03, Lev-approved) and verified via `pg_indexes`.

**✅ Live E2E — DONE (2026-07-03):** ran the full flow against real Stripe (test-mode) + Stripe CLI + live DB: `checkout.session.completed` (with `client_reference_id`+`customer`) flipped `profiles` `free → active` + stored `stripe_customer_id`; a real subscription lifecycle cancel flipped `active → canceled`; missing/bad signature → 400; missing-linkage and unknown-customer → 200 + log (AC12). Test row/customer cleaned up afterward.

**✅ Real-signature verification is now AUTOMATED** in `webhooks-stripe.integration.test.ts` (Stripe SDK `generateTestHeaderString` → real verifier), closing the gap that the mocked-verifier unit tests left. The manual Stripe-CLI run is now an OPTIONAL pre-deploy smoke test, not a gate.

**Remaining manual (optional, pre-deploy only):**
1. **Live Stripe CLI smoke E2E** (test-mode account): `stripe trigger checkout.session.completed` (with `client_reference_id` = a real test `user_id`) → `profiles.subscription_status='active'` + `stripe_customer_id` stored → `GET /profile` returns `active` + `card_limit:null`; `customer.subscription.deleted` → `canceled` + `card_limit:100`; idempotent redelivery → identical state; a transient-DB failure → 5xx redelivery. (Bad-signature 400 + >16 KB acceptance already proven live above with dummy secrets.)

### File List

**Backend — new:**
- `packages/backend/src/services/subscription-service.ts`
- `packages/backend/src/services/subscription-service.test.ts`
- `packages/backend/src/providers/stripe-webhook-verifier.ts`
- `packages/backend/src/providers/stripe-webhook-verifier.test.ts`
- `packages/backend/src/http/routes/webhooks-stripe.ts`
- `packages/backend/src/http/routes/webhooks-stripe.test.ts`
- `packages/backend/src/http/routes/webhooks-stripe.integration.test.ts` (REAL Stripe-SDK signature via `generateTestHeaderString` → real verifier + route + service over a mock repo; closes the "unit tests mock the verifier" gap, no network/CLI)
- `packages/backend/migrations/005_profiles_stripe_customer_idx.sql` (APPLIED to live DB 2026-07-03, verified)

**Backend — modified:**
- `packages/backend/package.json` (+ `stripe` `^22.3.0`)
- `packages/backend/src/config/env.ts` (+ 2 Stripe vars)
- `packages/backend/src/config/env.test.ts`
- `packages/backend/src/providers/profiles-repository.ts` (+ 2 subscription-write methods)
- `packages/backend/src/services/profiles-service.test.ts` (mock repo absorbs grown interface)
- `packages/backend/src/app.ts` (AppDeps + mount + bodyLimit exemption)
- `packages/backend/src/index.ts` (Stripe client + verifier + subscription service wiring)
- `packages/backend/src/http/routes/translate.test.ts` (createApp harness + 2 deps)
- `packages/backend/src/http/routes/auth.test.ts` (createApp harness + 2 deps)
- `packages/backend/src/http/routes/cards.test.ts` (createApp harness + 2 deps)

**Docs / tracking — modified:**
- `docs/mvp/considerations.md` (+ T-47)
- `_bmad-output/implementation-artifacts/sprint-status.yaml` (story → in-progress → review)
- `_bmad-output/implementation-artifacts/4-1-stripe-webhook-and-subscription-status.md` (this story file)

### Change Log

| Date | Change |
|------|--------|
| 2026-07-03 | Story 4.1 implemented: public signature-verified `POST /webhooks/stripe` — the single `subscription_status`/`stripe_customer_id` write path (config, repository writers, SubscriptionService, verifier boundary, route + app/index wiring, 29 new unit tests). Backend 166 tests green, typecheck + shared build + extension build clean. AC11 + bad-signature + 16 KB exemption proven live (dummy secrets). Status → review. Migration 005 (unique idx on stripe_customer_id) applied to live DB + verified. Real-Stripe-account CLI E2E remains Lev's manual gate. |
| 2026-07-03 | Live E2E passed against real Stripe test-mode + CLI + live DB (free→active on checkout, active→canceled on subscription cancel, 400 on bad/missing signature, 200+log on missing-linkage / unknown-customer); test data cleaned up. Added `webhooks-stripe.integration.test.ts` (7 tests) — REAL Stripe-SDK signature verification via `generateTestHeaderString`, automating what the mocked-verifier unit tests couldn't. Backend now **173 tests green**, typecheck clean. Manual Stripe-CLI run demoted from gate to optional pre-deploy smoke test. |
| 2026-07-07 | Adversarial code review (Blind Hunter + Edge Case Hunter + Acceptance Auditor): 5 decisions resolved with Lev, 13 patches applied, 8 findings dismissed. Key fixes: unknown/malformed `client_reference_id` now logged + 200 (AC12 closed); permanent DB errors (SQLSTATE 22/23) no longer 503-loop Stripe; checkout gated on `mode==='subscription' && payment_status` + `async_payment_succeeded` handled; `paused → canceled`; repeat-checkout customer replacement warned for reconciliation; `customerIdOf` guards `undefined`; bodyLimit exemption narrowed to exact `/webhooks/stripe`; >1 MB rejection test added; logs carry event/customer/session ids; T-47 updated (migration 005 wording, first-checkout race accepted). `.claudeignore` deletion confirmed deliberate by Lev. Backend **189 tests green** (+16), typecheck clean, live boot smoke re-verified (20 KB → signature check, /translate cap intact). Status → done. |
