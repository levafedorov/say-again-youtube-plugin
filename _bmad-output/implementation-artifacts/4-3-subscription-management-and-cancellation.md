---
baseline_commit: 7ea891cdc4bb30d305d130ff646bdd803cbc49c9
---

# Story 4.3: Subscription Management & Cancellation

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As a language learner,
I want to manage or cancel my subscription directly from the extension without contacting support,
so that I am fully in control of my billing.

> **This is the LAST story of Epic 4 and it closes the subscription loop.** 4.1 built the webhook that flips `subscription_status` (incl. `→ canceled`); 4.2 built the Upgrade path + the server card-limit backstop + the effective-limit wiring. **4.3 adds the ONE missing piece — self-serve management/cancellation — and it is deliberately tiny because Stripe owns the billing UI (DD-06/T-20).** Two halves: **(A) a new backend endpoint `POST /billing/portal`** that reads the caller's stored `stripe_customer_id`, mints a Stripe **Customer Portal** session via the SDK, and returns its one-time URL (404 `not_found` if the caller never subscribed) — it *writes nothing itself*; **(B) a client "Manage subscription" item** in the sidebar account dropdown (shown only when `authStore.isPro`, replacing the "Go Pro" item 4.2 activated), whose worker branch calls `POST /billing/portal` and opens the returned URL in a new tab. **Cancellation itself needs NO new server logic:** the user cancels inside Stripe's portal, Stripe fires `customer.subscription.deleted`/`.updated`, and **4.1's existing webhook** maps it to `canceled` — which **3.7's `GET /profile`** then reflects as free-tier and **4.2's effective-limit wiring** re-caps at 100, all already built. So AC4–AC7 are largely **VERIFY, not build**. **What is NOT in this story:** any in-extension billing/invoice/cancel UI (Stripe owns it, T-20), any new `subscription_status` write path (4.1 owns the only one), card archival / 30-day grace on downgrade (deferred, T-5). See the **Scope fence** and **design decisions (Task 0)** in Dev Notes before writing code.

## Acceptance Criteria

**Verbatim from the epic (Story 4.3):**

1. **Given** the sidebar account dropdown is open and the user has `subscription_status = "active"`, **Then** a "Manage subscription" item is shown in the dropdown (replacing the disabled "Go Pro" stub from Story 3.6); no popup exists — the sidebar is the sole account surface.
2. **Given** I click "Manage subscription", **When** `POST /billing/portal` is called, **Then** the backend creates a Stripe Customer Portal session using the caller's `stripe_customer_id` and returns a one-time URL; the extension opens it in a new tab.
3. **Given** a user who has never subscribed (no `stripe_customer_id`) triggers `POST /billing/portal`, **Then** the backend returns `{ error: { code: "not_found" } }` with HTTP 404.
4. **Given** the user cancels their subscription in the Stripe Customer Portal, **When** Stripe fires `customer.subscription.deleted` or `customer.subscription.updated` with a status mapping to `"canceled"`, **Then** Story 4.1's webhook handler sets `subscription_status = "canceled"` on the user's `profiles` row.
5. **Given** `subscription_status` reverts to `"canceled"` and the extension next calls `GET /profile`, **When** the Auth store is refreshed, **Then** the free tier is reflected, the 100-card limit is re-applied, and the "Manage subscription" item is replaced by Upgrade in the sidebar account dropdown.
6. **Given** an account that had more than 100 cards while subscribed is downgraded to the free tier, **Then** all existing cards remain fully viewable and replayable; new save attempts are blocked with the limit-reached notice once the card count exceeds 100.
7. **Given** the downgrade is applied, **Then** no cards are automatically archived or deleted — card archival is a target-stage feature deferred from MVP.

### Acceptance criteria not stated in the epic but required to leave the system working (the dev agent owns these)

8. **`POST /billing/portal` is authenticated and strictly per-caller — the `stripe_customer_id` comes from the JWT-resolved `userId`, never the request body.** The route mirrors `/cards` and `/profile`: `route.use('/*', requireAuth)`, then `const userId = c.get('userId') as string` (`require-auth.ts:34` sets it; `profile.ts:36`/`cards.ts:38` read it). The billing service resolves the customer id **only** by that `userId` (per-user isolation, T-3 — a user can never open another user's portal). An unauthenticated call → 401 `unauthenticated` (the middleware throws). The endpoint takes **no meaningful request body** (an empty `{}` POST) — do not parse or trust body input.

9. **The Stripe SDK is contained in ONE provider boundary; the route and service are unit-testable without the real SDK or a real secret.** Mirror 4.1's discipline (AC9 of 4.1): the `stripe.billingPortal.sessions.create(...)` call lives **only** in a new `providers/stripe-billing-portal.ts` (exactly as `webhooks.constructEvent` lives only in `providers/stripe-webhook-verifier.ts`, `:17-40`). The route depends on a `BillingService` **interface**; the `BillingService` depends on a `BillingPortalProvider` **interface** + the `ProfilesRepository` — both mockable in tests with no network and no `STRIPE_SECRET_KEY`. Do **NOT** `import Stripe` inside the route or the service. Reuse the **existing** `stripe` instance built once in `index.ts:79` (`new Stripe(config.stripeSecretKey)`) — do not construct a second client.

10. **`stripe_customer_id` stays webhook-owned and is NEVER surfaced through `GET /profile` / `GetProfileResponse`.** Today it is deliberately hidden: `getProfile` selects only `native_language, hover_to_pause, subscription_status` (`profiles-repository.ts:75-80`, comment "stripe_customer_id is never surfaced"); the shared `GetProfileResponseSchema` has no such field (`shared/profile.ts`). This story reads the id via a **new internal-only** `ProfilesRepository.getStripeCustomerId(userId)` consumed solely by the `BillingService` — it must **not** widen `GetProfileResponse` or send the id to the client (NFR13/privacy: the client never needs the raw Stripe customer id, only the minted portal URL). The `profiles` row always exists (auto-provision trigger, migration `002`), so a `null` return means "never subscribed" → 404, not "no row".

11. **A caller with no `stripe_customer_id` gets `not_found` (404), not a crash and not a broken portal (AC3).** The `BillingService` reads `getStripeCustomerId(userId)`; if it is `null`/empty → `throw notFound('No billing account found.')` (the factory + `not_found → 404` mapping already exist: `services/errors.ts:42-44`, `error-handler.ts:14`, `shared/errors.ts:10`) — **before** any Stripe call. A transient DB read failure while fetching the id is a **different** class → `serviceUnavailable` (503, retryable), never conflated with `not_found`. This is the same deliberate-error-class discipline as 4.1's AC12.

12. **`STRIPE_PORTAL_RETURN_URL` is added to the fail-fast config now (it was explicitly deferred from 4.1).** 4.1 added `STRIPE_SECRET_KEY` + `STRIPE_WEBHOOK_SECRET` to `REQUIRED_VARS` but deliberately left out `STRIPE_PORTAL_RETURN_URL` ("adding it now would fail every current deploy for an unused var" — 4.1 AC11, `config/env.ts` header comment). This story is where it lands: add it to `BackendConfig` + `REQUIRED_VARS` + the returned object (three edits, mirroring the two existing Stripe keys), update `env.test.ts` + any full-env fixture + `.env.example`. A deploy without it now exits 1 at startup (the `loadEnv` contract). **Its VALUE is a deploy decision (Task 0 / Lev):** `return_url` must be a public **`https://`** URL (Stripe rejects non-http; a `chrome-extension://` page cannot be used) — the extension has no hosted page, so pick a simple destination (product landing / a "you can close this tab" page / `https://www.youtube.com`). Record the chosen value in Dev Notes + `docs/mvp/considerations.md`; deploy sets the real env value.

13. **The client "Manage subscription" flow needs NO signed-out plumbing and NO new client config.** The item renders **only** for `authStore.isPro` (`signedIn && subscription_status === 'active'`, `auth-message.ts:32-41`) — an already-signed-in user — so the worker branch always has a session; it needs none of 4.2's `pending-upgrade` continuation. It also needs **no** `config.ts` change: the portal URL is minted by the backend, so there is no `STRIPE_PAYMENT_LINK`-equivalent client var (confirmed — `config.ts` unchanged). The worker POSTs to `/billing/portal` through the **existing refresh-aware** `runAuthorized(authedRequestDeps, token => …)` wrapper (`authed-request.ts:44-84`) so a 401 mid-flight transparently refreshes + retries once, exactly like `getProfile`/cards sync.

14. **A `not_found` (404) from the portal call surfaces a non-blocking notice, never a broken tab.** Only a pro user reaches "Manage subscription", so a 404 is an edge (data drift / a cancel racing the click). The worker maps a `not_found` failure to a distinct reason; the client shows a non-blocking error (mirror 4.2's `onGoPro` `console.error` + notice path) and opens nothing. `not_found` is already in the client `CardApiErrorCode` whitelist (`cards-api.ts` parseErrorCode, 4.2), so it parses through without collapsing to `internal`.

15. **Downgrade → free tier is VERIFIED end-to-end, not rebuilt (AC4–AC7).** No new code makes a cancel take effect — the chain already exists: 4.1's webhook maps `customer.subscription.deleted`/`.updated`→`canceled`; 3.7's `GET /profile` derives free-tier `card_limit: 100` + `isPro: false`; 4.2's `phrasesStore` effective limit re-caps at 100 and the server `POST /cards` 403 backstop re-engages; the sidebar swaps "Manage subscription"→"Upgrade" because `isPro` flips false; 4.2's `use-foreground-refresh.ts` re-pull surfaces it on the next natural return to the YouTube tab (no push/poll). Cards over 100 stay viewable/replayable and nothing is archived/deleted (T-5). The dev agent must **prove** this round-trip (Task 6 backend cancel-webhook regression is green; Task 7 live cancel gate), not add a parallel path.

16. **No regression.** `AppDeps` GROWS (a `billingService`) — **every** `createApp({...})` harness in the backend tests must absorb the addition without breaking compilation (same lesson as 4.1/4.2 growing deps). The extension gains a new message type + api-client + worker branch — the `onMessage` cast union and imports must include them. Backend typecheck + test, extension typecheck + test, `pnpm --filter shared build` (**only if** a shared file is touched — see the optional shared response type in Task 4), and `pnpm --filter extension build` (WXT) all clean. Target ~80% on the new backend billing service + route; ~70% on the touched client api-client/message logic.

## Tasks / Subtasks

> **Do Task 0 FIRST.** It settles, against reality (MCP-first, per CLAUDE.md), the things this story hinges on: (a) the exact `stripe.billingPortal.sessions.create` contract + the **Dashboard portal-activation prerequisite**; (b) the `profiles.stripe_customer_id` read (column + unique index already exist from 4.1 — no migration); (c) the `STRIPE_PORTAL_RETURN_URL` value decision; (d) the client response-shape alignment with `runAuthorized`; (e) the message-file naming. Then build **backend server-first, then client**: config (Task 1) → repo read + provider + service (Task 2) → route + app/index wiring (Task 3) → client message + api-client + worker branch (Task 4) → sidebar "Manage subscription" item (Task 5) → tests (Task 6) → manual live gate (Task 7) → docs (Task 8). Read Dev Notes → "Scope fence" and "The design decisions" before starting.

- [x] **Task 0 — Verify against reality: portal API + Dashboard prerequisite, profiles read, return-URL value, client shape, message naming (AC 2, 3, 8–14) [MCP-first per CLAUDE.md; blocks the design]**
  - [x] **Stripe Customer Portal session (AC2) — CONFIRMED via Stripe MCP 2026-07-08, re-verify the SDK path.** `stripe.billingPortal.sessions.create({ customer, return_url })` returns a portal-session object whose short-lived `url` is what the extension opens. `return_url` is **required** unless a default is configured in the Dashboard — we pass it explicitly from `STRIPE_PORTAL_RETURN_URL`. Confirm the method path/typing on `stripe@^22.3.0` (already a dep from 4.1) via context7 `/stripe/stripe-node` or Stripe MCP. **Record the deploy prerequisite (Lev's setup gate):** the Customer Portal must be **activated + configured in the Stripe Dashboard test-mode sandbox** (`dashboard.stripe.com/test/settings/billing/portal`) or `sessions.create` **errors** — flag this clearly for Lev, it is the analogue of 4.2's "real Stripe test-mode pay" gate.
  - [x] **profiles read (AC3/AC10) — no migration.** RE-CONFIRM via `mcp__supabase__list_tables` (or a probe `mcp__supabase__execute_sql`) that `public.profiles` has `stripe_customer_id text` (nullable) and the unique partial index `profiles_stripe_customer_id_key` (migration `005`, applied live 2026-07-03). The read is a plain scoped `select('stripe_customer_id').eq('user_id', userId).single()` on the **shared service-role client** (same instance `getProfile` uses). The row always exists (trigger, migration `002`) → `.single()` is safe; a `null` column value = never subscribed → 404. **No new table/column/migration.**
  - [x] **`STRIPE_PORTAL_RETURN_URL` value (AC12) — DECISION, flag for Lev.** Must be a public `https://` URL (Stripe rejects non-http; no `chrome-extension://`). Propose a default (e.g. `https://www.youtube.com` or a simple product/landing page) and **record Lev's choice**; the real value is injected by deploy (no `.env` in repo — mirror `WXT_BACKEND_URL`/Stripe-secret handling). Do not hardcode a value in code — it comes from config.
  - [x] **Client response shape + `runAuthorized` alignment (AC13).** The worker calls the backend via `runAuthorized(authedRequestDeps, (token) => createPortalSession(apiDeps, token))`. Confirm the api-client returns `{ ok: true; url: string } | CardApiFailure` — the same `Authed<S>` shape (`S = { url }`) `getProfile` returns `{ profile }` / `listCards` returns `{ cards }` (reuse `CardApiDeps`/`CardApiFailure`/`parseErrorCode` from `cards-api.ts`; `authed-request.ts:44-84`).
  - [x] **Message file naming (AC13) — DECISION.** Prefer a new sibling `lib/messaging/billing-message.ts` (`{ type: 'billing/manage' }` + `BillingManageResponse`) mirroring 4.2's `upgrade-message.ts`, over widening `upgrade-message.ts` — billing management is a distinct concern from upgrade. Record the choice; either compiles.

- [x] **Task 1 — Backend config: `STRIPE_PORTAL_RETURN_URL` fail-fast (AC 12)** [config/env.ts (+ env.test.ts); .env.example]
  - [x] `config/env.ts`: add `stripePortalReturnUrl: string` to `BackendConfig`; add `'STRIPE_PORTAL_RETURN_URL'` to `REQUIRED_VARS`; add `stripePortalReturnUrl: source.STRIPE_PORTAL_RETURN_URL!` to the returned config object (three edits mirroring the two existing Stripe keys). Update the header comment (currently notes the portal var is deferred to 4.3) to say it landed in 4.3.
  - [x] `config/env.test.ts`: assert `loadEnv` throws `EnvValidationError` naming `STRIPE_PORTAL_RETURN_URL` when missing; a fully-populated source yields it on the config. **Add it to every full-env fixture** used by other config/app tests so they stay green (grep for the existing Stripe keys in fixtures).
  - [x] Update `.env.example`/`.env.sample` (grep — 4.1 added the other Stripe vars there) with `STRIPE_PORTAL_RETURN_URL=` (no real value).

- [x] **Task 2 — Backend: profiles read + Stripe portal provider + billing service (AC 2, 3, 8–11)** [providers/profiles-repository.ts (+ .test.ts); providers/stripe-billing-portal.ts (NEW); services/billing-service.ts (+ .test.ts) (NEW)]
  - [x] `providers/profiles-repository.ts`: add `getStripeCustomerId(userId: string): Promise<string | null>` to the `ProfilesRepository` interface + its Supabase impl. Query the shared service-role client: `client.from('profiles').select('stripe_customer_id').eq('user_id', userId).single()` → return `data.stripe_customer_id ?? null`. Throw the raw PostgREST error on failure (mirror `getProfile`/`mergeSettings` — the service maps it). Reuse the existing `isMissingRowError`/`PGRST116` pattern (`profiles-service.ts:19-21`) if `.single()` can error on a (shouldn't-happen) missing row. **Do NOT** add `stripe_customer_id` to `getProfile`/`ProfileRow`/`GetProfileResponse` (AC10 — internal-only read).
  - [x] `providers/stripe-billing-portal.ts` (**NEW** — the SDK boundary, mirror `stripe-webhook-verifier.ts`): export a `BillingPortalProvider` interface `{ createSession(customerId: string): Promise<{ url: string }> }` and `createStripeBillingPortal(stripe: Stripe, returnUrl: string): BillingPortalProvider` that calls `stripe.billingPortal.sessions.create({ customer: customerId, return_url: returnUrl })` and returns `{ url: session.url }`. This is the **only** file that imports/touches the Stripe SDK for this story.
  - [x] `services/billing-service.ts` (**NEW**): export a `BillingService` interface `{ createPortalSession(userId: string): Promise<{ url: string }> }` and `createBillingService(deps: { portal: BillingPortalProvider; repository: ProfilesRepository })`. `createPortalSession(userId)`: (1) `const customerId = await repository.getStripeCustomerId(userId)` **inside** a try/catch that maps a raw store error → `serviceUnavailable` (503, AC11); (2) if `customerId` is null/empty → `throw notFound('No billing account found.')` (AC3/AC11) — thrown **outside/after** the store-read try/catch so it surfaces as 404, never swallowed into 503 (same discipline as 4.2's `limitReached`); (3) `return await portal.createSession(customerId)`. Decide + record how a **Stripe API failure** from `createSession` maps (recommend `serviceUnavailable` 503 — a transient upstream/portal-not-configured failure the client can retry; a `notFound` from the store is the only 404). Do **not** import Stripe here (AC9).
  - [x] Add tests as `.test.ts` grows (see Task 6).

- [x] **Task 3 — Backend: `POST /billing/portal` route + app/index wiring (AC 2, 3, 8, 16)** [http/routes/billing.ts (NEW); app.ts; index.ts]
  - [x] `http/routes/billing.ts` (**NEW**, mirror `profile.ts`): `createBillingRoute(service: BillingService, requireAuth: MiddlewareHandler)` → `const route = new Hono<{ Variables: { userId: string } }>(); route.use('/*', requireAuth); route.post('/portal', async (c) => { const userId = c.get('userId') as string; const { url } = await service.createPortalSession(userId); return c.json({ url }) }); return route`. No body parse (AC8). Thrown `DomainError`s propagate to the single `onError` seam — the handler builds no error responses.
  - [x] `app.ts`: add `billingService: BillingService` to the `AppDeps` interface; mount `app.route('/billing', createBillingRoute(deps.billingService, deps.requireAuth))` alongside `/cards`/`/profile` (`:68-75`). It is subject to the global 16 KB `bodyLimit` (fine — the POST body is empty); **do NOT** touch the exact-path `/webhooks/stripe` exemption (`:64-67`).
  - [x] `index.ts`: construct the graph reusing the **existing** `stripe` (`:79`) and `profilesRepository` (`:67`): `const billingPortal = createStripeBillingPortal(stripe, config.stripePortalReturnUrl); const billingService = createBillingService({ portal: billingPortal, repository: profilesRepository })`; add `billingService` to the `createApp({...})` call. No new Stripe client.

- [x] **Task 4 — Client: billing message + api-client + refresh-aware worker branch (AC 2, 8, 13, 14)** [lib/messaging/billing-message.ts (NEW); lib/messaging/auth-client.ts; lib/sync/billing-api.ts (NEW, +.test.ts); entrypoints/background.ts]
  - [x] `lib/messaging/billing-message.ts` (**NEW**, mirror `upgrade-message.ts`): `export type BillingMessage = { type: 'billing/manage' }` and `export type BillingManageResponse = { ok: true } | { ok: false; reason: 'not_found' | 'unavailable' | 'error' }` (no `signed-out` — the item is pro-only, AC13).
  - [x] `lib/messaging/auth-client.ts`: add `export async function manageSubscription(): Promise<BillingManageResponse> { const msg: BillingMessage = { type: 'billing/manage' }; return (await browser.runtime.sendMessage(msg)) as BillingManageResponse }` (mirror `startUpgrade()`, `:29-32`); import the new types.
  - [x] `lib/sync/billing-api.ts` (**NEW**, mirror `profile-api.ts`): `export async function createPortalSession(deps: CardApiDeps, token: string): Promise<{ ok: true; url: string } | CardApiFailure>` → `POST ${deps.baseUrl}/billing/portal`, headers `{ 'Content-Type': 'application/json', Authorization: \`Bearer ${token}\` }`, body `'{}'`; on `res.ok` → `{ ok: true, url: (await res.json()).url }`; else `{ ok: false, code: parseErrorCode(await res.json().catch(() => ({}))) }`. Reuse `CardApiDeps`/`CardApiFailure`/`parseErrorCode` from `cards-api.ts` (AC13/AC14 — `not_found` already whitelisted there).
  - [x] `entrypoints/background.ts`: add the `billing/manage` type to the `onMessage` cast union (`:274`) + the import (`:15`). Add an `else if (msg?.type === 'billing/manage')` branch **before** the final `else` (`:437`): call `runAuthorized(authedRequestDeps, (token) => createPortalSession(apiDeps, token))`; on `{ ok: true, url }` → `await browser.tabs.create({ url })` then `sendResponse({ ok: true })`; on failure map the code → `sendResponse({ ok: false, reason: code === 'not_found' ? 'not_found' : 'error' })` (AC14); wrap in `.catch` → `{ ok: false, reason: 'error' }`. `return true` already keeps the channel open (`:442`). No `STRIPE_PAYMENT_LINK`-style unset guard needed (URL comes from the backend).
  - [x] **Optional shared response type (record the choice):** a `{ url: string }` response is trivial; adding a shared `BillingPortalResponse` schema is nice for cross-package type-safety but pulls in a `pnpm --filter shared build`. Default: **skip it** (keep the client reading `.url` directly) unless you want the symmetry — if added, run the shared build (AC16).

- [x] **Task 5 — Client: "Manage subscription" dropdown item (AC 1, 5, 13, 14)** [components/SidebarAccount.vue]
  - [x] `SidebarAccount.vue`: add a sibling dropdown item next to "Go Pro" (`:36-43`) — `<button v-if="authStore.isPro" :class="$style.menuItem" role="menuitem" @click="onManageSubscription">Manage subscription</button>`. Keep the existing "Go Pro" item at `v-if="!authStore.isPro"` (the two are mutually exclusive → AC1 "replacing the Go Pro stub"; AC5 "replaced by Upgrade" is the same gate flipping when `isPro` goes false). Update the `:33-35` comment to note the pro branch now shows Manage subscription.
  - [x] `<script setup>`: import `manageSubscription` from `../lib/messaging/auth-client`; add `async function onManageSubscription() { close(); try { const res = await manageSubscription(); if (!res.ok) console.error('[SayAgain] Manage subscription did not open a tab:', res.reason) } catch (err) { console.error('[SayAgain] Manage subscription failed', err) } }` (mirror `onGoPro`, `:95-103`). Reuse the existing `.menuItem` style — no new styles. (Optional cleanup: remove the now-dead `.disabled` CSS `:207-214` — cosmetic, review-dismissed noise in 4.2; leave or drop.)
  - [x] Verify AC1/AC5 by state: signed-in **free** → "Go Pro" only; signed-in **pro** → "Manage subscription" only; after a cancel flips `isPro` false (`refresh()`), the item reverts to "Go Pro"/Upgrade with no reload.

- [x] **Task 6 — Tests (AC 1–16)** [backend + extension]
  - [x] **Backend billing service** (`billing-service.test.ts`, bare unit): customer id present → returns `{ url }` and `portal.createSession` called with the resolved id (AC2); customer id `null` → `notFound` thrown, `portal.createSession` **not** called (AC3/AC11); store read throws → `serviceUnavailable`, not `not_found` (AC11); (record + test) a `portal.createSession` failure → the chosen mapping (503). Mock `ProfilesRepository.getStripeCustomerId` + a fake `BillingPortalProvider` (`{ createSession: vi.fn(async () => ({ url: 'https://billing.stripe.com/...' })) }`) — no real Stripe (AC9).
  - [x] **Backend route** (`billing.test.ts`, bare-Hono harness like `webhooks-stripe.test.ts`): mount `createBillingRoute(mockService, authorizedMiddleware)` on a fresh `Hono()` with `errorHandler`; `POST /billing/portal` → 200 `{ url }` and `service.createPortalSession` called with `'user-uuid-123'` (AC2/AC8); service throwing `notFound()` → 404 `{ error: { code: 'not_found' } }` (AC3); with `unauthorizedMiddleware` → 401 (AC8). **Update EVERY `createApp({...})` harness** (e.g. `cards.test.ts`, any full-app test) to add a `billingService` stub so compilation stays green (AC16).
  - [x] **Extension** (`billing-api.test.ts`, mirror `profile-api.test.ts`): `createPortalSession` POSTs `/billing/portal` with `Authorization: 'Bearer <token>'` + body `'{}'` and returns `{ ok: true, url }` on 200 (AC2/AC13); a 404 body maps to `{ ok: false, code: 'not_found' }` (AC14); a thrown fetch / non-ok maps to a failure code. Optionally a message-contract or `manageSubscription` client test (mock `browser.runtime.sendMessage`). The worker branch + Vue component are **manual** (A-08 skips worker glue + Vue).
  - [x] Run `pnpm --filter backend typecheck && test`, `pnpm --filter extension typecheck && test`, `pnpm --filter shared build` (**only if** the optional shared type was added), `pnpm --filter extension build`. Confirm counts rise and nothing regressed (AC16).

- [x] **Task 7 — Manual end-to-end verification [the real gate — memory: run it, not just typecheck]**
  - [x] **Lev's Stripe setup gate (Task 0):** the Customer Portal is **activated + configured** in the Stripe Dashboard **test-mode** sandbox, and `STRIPE_PORTAL_RETURN_URL` is set for the running backend. Without this, `sessions.create` errors (503) — verify the config is in place first.
  - [x] Build chain green (Task 6). Then **run the extension live** (WXT dev, load in Chrome MV3 on a `youtube.com/watch*` page) — memory: start the dev server, don't trust typecheck alone.
  - [x] **Pro dropdown (AC1):** as a signed-in **active** test user (use the account made pro in 4.2's pay round-trip, or set `subscription_status='active'` via `mcp__supabase__execute_sql`), open the account dropdown → "Manage subscription" is shown (not "Go Pro").
  - [x] **Open portal (AC2):** click "Manage subscription" → a new tab opens the Stripe Customer Portal (`https://billing.stripe.com/...`) for that customer.
  - [x] **Cancel round-trip (AC4/AC5/AC6/AC7) — Lev's manual gate (real Stripe test-mode):** cancel the subscription inside the portal → 4.1's webhook fires (`customer.subscription.deleted`/`.updated`) → `subscription_status → canceled` (verify the `profiles` row via `mcp__supabase__execute_sql`) → return to YouTube, refocus the sidebar → `use-foreground-refresh` re-pull → the dropdown reverts to "Go Pro"/Upgrade, the counter/limit notice reappear, the 100-limit is re-applied, and existing cards (incl. any over 100) are still viewable/replayable, none archived/deleted.
  - [x] **404 backstop (AC3):** as a signed-in user with **no** `stripe_customer_id` (drive a fresh test user; force the item or hit `POST /billing/portal` directly with that user's token) → 404 `not_found`; confirm the client surfaces a non-blocking error and opens no tab (AC14).
  - [x] Flag clearly which portions are Lev's manual gate (the Dashboard portal config + the real cancel in Stripe) vs. agent-verifiable (the route/service/api-client unit suites + the 404 path against the running backend).

- [x] **Task 8 — Document trade-offs & update tracking (AC 7, 12, 15)** [docs/mvp/considerations.md; sprint-status.yaml]
  - [x] Add **T-49** (next free id — confirm by grepping `considerations.md`) in **plain-language Russian, no anglicisms**, consistent with the surrounding T-47/T-48 rows (memory). Cover: `POST /billing/portal` mints a Customer Portal session from the caller's `stripe_customer_id` and **writes nothing** (cancellation flows back through 4.1's webhook — no new server logic); `stripe_customer_id` stays webhook-owned + internal-only (never in `GET /profile`); the Stripe SDK stays in one provider boundary (`stripe-billing-portal.ts`); `STRIPE_PORTAL_RETURN_URL` now required (the var 4.1 deferred) + its value is a deploy decision (public `https://`, extension has no hosted page) + the **Dashboard portal-activation prerequisite**; the client "Manage subscription" item is pro-only (no signed-out plumbing, no new client config) and reuses the refresh-aware authed path; downgrade → free is the **existing** 4.1+3.7+4.2 chain (VERIFY not build) with **no archival** (T-5). Link **T-20** (Customer Portal delegation this fulfils), **T-47** (the 4.1 webhook that handles the resulting cancel event), **T-48** (4.2's Upgrade + effective limit + the "Go Pro"→"Manage subscription" hand-off + the `use-foreground-refresh` seam), **T-5** (no archival/grace on downgrade), **T-32** (env-var pattern). Note this **closes Epic 4**.
  - [x] Update `sprint-status.yaml`: `4-3-subscription-management-and-cancellation: ready-for-dev` now (this workflow does it) → `in-progress`/`review`/`done` as dev-story/code-review progress; add a dated comment. (`epic-4` is already `in-progress`; after 4.3 is `done`, the epic can transition to `done` — Lev's call, plus the optional Epic 4 retrospective.)

## Dev Notes

### Scope fence — what this story IS NOT (defer, do not build)
- **Any in-extension billing / invoice / plan / cancel UI** — **Stripe owns it (DD-06, T-20).** We only mint a portal session and open Stripe's hosted page. No billing form, no invoice list, no in-app cancel confirmation.
- **A new `subscription_status` write path** — **4.1 owns the ONLY one** (the webhook). `POST /billing/portal` writes **nothing**; the cancel takes effect when Stripe fires `customer.subscription.*` back into 4.1's existing handler. `PATCH /profile` still writes only `native_language`/`hover_to_pause` (3.7/4.1 discipline holds).
- **Card archival / 30-day grace on downgrade** — **deferred (T-5).** Cards over 100 stay viewable + new saves blocked over 100 (already the free-tier behavior via 4.2's effective limit + 403 backstop). No archival, no deletion, no restore window.
- **A webhook→extension push or a polling loop for instant cancel reflection** — out of scope. The cancel reflects on the next natural `GET /profile` re-pull via 4.2's `use-foreground-refresh` seam (AC15). (4.2 noted 4.3 *could* swap that seam for a bounded poll/push — **not** in this story unless Lev asks; keep the single seam.)
- **Surfacing `stripe_customer_id` to the client** — never (NFR13/privacy). The client only ever gets the minted portal URL.
- **Deep-link portal flows** (`flow_data`, e.g. a direct `subscription_cancel` deep link) — out of scope. We open the portal homepage; the user cancels there. (Recorded as a possible later nicety, not built.)

### The design decisions (Task 0) — read before writing code
1. **The Stripe SDK is contained in ONE provider boundary (AC9).** `stripe.billingPortal.sessions.create` lives only in the new `providers/stripe-billing-portal.ts`, exactly as `constructEvent` lives only in `stripe-webhook-verifier.ts`. The route and `BillingService` are SDK-free and unit-testable with a mocked `BillingPortalProvider` (no `STRIPE_SECRET_KEY`, no network). Reuse the single `stripe` instance from `index.ts:79` — do not build a second client.
2. **`stripe_customer_id` is read internal-only, never surfaced (AC10).** A new `ProfilesRepository.getStripeCustomerId(userId)` on the shared service-role client, consumed solely by the `BillingService`. `getProfile`/`GetProfileResponse` are unchanged — the client never sees the raw customer id, only the portal URL.
3. **`not_found` (404) is thrown before any Stripe call and is a distinct error class (AC3/AC11).** Null customer id → `notFound()`. A transient store-read failure → `serviceUnavailable` (503). Never conflate them (4.1's AC12 discipline). Record how a Stripe-side `createSession` failure maps (recommended: `serviceUnavailable` 503).
4. **`STRIPE_PORTAL_RETURN_URL` lands now (deferred from 4.1) + fails fast (AC12).** Its value is a deploy decision — a public `https://` URL (Lev's choice, Task 0). The Customer Portal must be **activated in the Stripe Dashboard test-mode sandbox** or `sessions.create` errors (Lev's setup gate, Task 7).
5. **The client "Manage subscription" flow is pro-only → minimal (AC13).** Rendered only for `authStore.isPro` (already signed-in), so no signed-out/`pending-upgrade` continuation and no new client config. The worker POSTs via the existing refresh-aware `runAuthorized` path. A `not_found` surfaces a non-blocking notice, never a broken tab (AC14).
6. **Downgrade → free is VERIFIED, not rebuilt (AC4–AC7/AC15).** The cancel chain (4.1 webhook → 3.7 `GET /profile` → 4.2 effective limit + 403 backstop + sidebar gate + `use-foreground-refresh`) already exists. Prove the round-trip live; add no parallel path.

### Token ownership / boundary (unchanged from Epic 3/4.1/4.2)
The user id and tokens stay worker-owned; the sidebar only ever sees the sanitized `SessionView` (`{ signedIn, email, isPro }`, NFR13). `subscription_status` remains webhook-owned and down-only — this story reads it (via `GET /profile` / `isPro`) and never writes it. `stripe_customer_id` is server-internal — read only inside the `BillingService`, never sent to the client. The one new outward call is `POST /billing/portal` (authenticated, per-caller, minting a Stripe-hosted URL) — no new trust surface in the extension.

### What already exists (do NOT rebuild — extend & wire)
**Backend:**
- **`index.ts:79`** — `const stripe = new Stripe(config.stripeSecretKey)` (from 4.1). **Reuse this instance** for the portal provider — do not construct a second. The graph pattern (`repositories → services → createApp({...})`, `:66-98`) is where `billingService` is added, reusing `profilesRepository` (`:67`).
- **`providers/stripe-webhook-verifier.ts:17-40`** — the exact SDK-boundary template: `createStripeWebhookVerifier(stripe, secret)` wrapping one SDK method behind an interface. Mirror it for `createStripeBillingPortal(stripe, returnUrl)`.
- **`providers/profiles-repository.ts:75-80`** — `getProfile` selects only `native_language, hover_to_pause, subscription_status` ("stripe_customer_id is never surfaced"); `setSubscriptionByUserId` (`:108-138`) already reads `stripe_customer_id` internally. Add the read-only `getStripeCustomerId` here; do NOT widen `getProfile`.
- **`services/errors.ts:42-44`** — `notFound(message?, cause?)` already exists (code `not_found`); `serviceUnavailable` (`:54-59`) for transient store failures. `http/error-handler.ts:14` maps `not_found → 404`; `shared/errors.ts:10` has `not_found` in the union. **All the error plumbing exists** — no change to shared/error-handler.
- **`http/routes/profile.ts` / `cards.ts`** — the authenticated-route template: `route.use('/*', requireAuth)`, `const userId = c.get('userId') as string` (`require-auth.ts:34` sets it), `return c.json(...)`, errors propagate to `onError`. Mirror for `billing.ts` (a POST with no body parse).
- **`app.ts:23-37,64-75`** — `AppDeps` interface + route mounting; the global 16 KB `bodyLimit` skips exactly `/webhooks/stripe` (`:64-67`) — leave that untouched; mount `/billing` like `/cards`/`/profile`.
- **`config/env.ts:14-33,60-79`** — `BackendConfig` + `REQUIRED_VARS` + `loadEnv` fail-fast; the two Stripe keys are already there with a comment noting the portal var is 4.3. Add the third key.
- **Test harnesses:** `webhooks-stripe.test.ts:26-31` (bare-Hono `new Hono()` + `onError` + one route, SDK mocked behind the interface) and `cards.test.ts:39-45,73-83` (full `createApp` with every service a `vi.fn()` stub, fake auth middleware `c.set('userId', 'user-uuid-123')`). Use the bare-Hono pattern for `billing.test.ts`; grow every `createApp` call with a `billingService` stub.

**Extension:**
- **`components/SidebarAccount.vue:33-43,95-103`** — the "Go Pro" item (`v-if="!authStore.isPro"`, `@click="onGoPro"`) 4.2 activated, and the comment "Becomes 'Manage subscription' in Story 4.3". Add the sibling pro item; mirror `onGoPro`. Reuse `.menuItem` (`:203-205`); the unused `.disabled` CSS (`:207-214`) can be dropped (cosmetic).
- **`lib/messaging/upgrade-message.ts` + `auth-client.ts:29-32`** — the message-union + client-wrapper shape (`upgrade/start` + `startUpgrade()` + `UpgradeStartResponse`). Mirror as a sibling `billing-message.ts` + `manageSubscription()`.
- **`entrypoints/background.ts:273-442`** — the single `onMessage` if/else chain (`return true` at `:442` keeps the channel open); the `upgrade/start` branch (`:329-368`) is the template for opening a tab + response shapes; `apiDeps` (`:57`, `baseUrl: BACKEND_URL`) + `authedRequestDeps` (`:75-83`) + `runAuthorized` (`authed-request.ts:44-84`) are the refresh-aware authed-call path (see `fetchAndCacheProfile`, `:160-170`). Add the `billing/manage` branch calling `createPortalSession` through `runAuthorized`.
- **`lib/sync/profile-api.ts:28-48` / `cards-api.ts:45-64`** — the api-client template (`Bearer` header, `parseErrorCode`, `CardApiDeps`/`CardApiFailure`); `parseErrorCode` already whitelists `not_found`. Mirror as `billing-api.ts`.
- **`lib/sync/authed-request.ts:44-84`** — `runAuthorized` (single-flight 401→refresh→retry-once). The worker uses it so the portal POST inherits transparent token refresh.
- **`stores/auth.ts:18-43`** — `isPro`/`signedIn`/`subscriptionStatus`/`cardLimit` + `refresh()`; `isPro` derived worker-side (`auth-message.ts:32-41`) as `signedIn && subscription_status === 'active'`. This gates the new item and flips it on cancel.
- **`lib/config.ts`** — `BACKEND_URL` (used) + `STRIPE_PAYMENT_LINK` (from 4.2). **No change** — the portal URL comes from the backend.
- **`lib/profile/use-foreground-refresh.ts`** (4.2) — the single re-pull seam that surfaces the cancel on the next return to the tab (AC15). Do not add a second refresh path.
- **Test patterns:** `profile-api.test.ts` (`makeDeps`/`mockFetch`, assert URL + method + `Authorization` header + result shape) for `billing-api.test.ts`; `auth.test.ts`/`auth-message.test.ts` for a client-wrapper/message test. Worker glue + Vue components are manual (A-08).

### Library / framework specifics (verify via MCP; do not bump anything)
- **No new dependency.** `stripe@^22.3.0` is already a backend dep (4.1); `billingPortal.sessions.create` is on it. The extension gains no dep (the portal URL is just a string opened via `browser.tabs.create`). No new manifest permission (external `https://billing.stripe.com/...` tab works under the current `permissions`).
- **Stripe `billingPortal.sessions.create({ customer, return_url })`** → `{ url }` (short-lived). `return_url` required (we pass `STRIPE_PORTAL_RETURN_URL`). **Prerequisite:** the Customer Portal must be activated/configured in the Dashboard test-mode sandbox (Task 0/7 — Lev's gate). Confirmed via Stripe MCP 2026-07-08.
- **Supabase `@supabase/supabase-js` `^2.45`** — `.select('stripe_customer_id').eq('user_id', userId).single()` on the shared service-role client. Column + unique partial index already exist (migration `005`) — no migration.
- **Hono `^4.6`** — `/billing/portal` is an authenticated route mirroring `/cards`/`/profile`; the 404/401 flow through the existing `onError`/`STATUS_BY_CODE` seam. `app.ts` global bodyLimit unaffected (empty POST body).

### Testing standards (DD-11 / A-08)
- Backend API/service ~80%: the `BillingService` (customer-id-null → 404, present → `{ url }`, store error → 503, Stripe error → chosen mapping) against a mocked `ProfilesRepository` + `BillingPortalProvider`; the `POST /billing/portal` route (200/404/401) via the bare-Hono harness. No real SDK, no secret.
- Client api-client/messaging ~70%: `billing-api.createPortalSession` (POST + auth header + `{ ok, url }` / mapped failure incl. `not_found`); optionally the `manageSubscription` wrapper / message contract.
- Vue component (SidebarAccount) + live cancel round-trip: **manual** (A-08 skips Vue + E2E). The Stripe Dashboard portal config + the real cancel are Lev's gate (as 4.1/4.2).

### Project Structure Notes
```
packages/backend/
  src/config/env.ts (+ env.test.ts)          — UPDATE: + STRIPE_PORTAL_RETURN_URL (fail-fast; the var 4.1 deferred)
  src/providers/profiles-repository.ts (+.test) — UPDATE: + getStripeCustomerId(userId) (internal-only read)
  src/providers/stripe-billing-portal.ts      — NEW: BillingPortalProvider (the SDK boundary)
  src/services/billing-service.ts (+.test.ts) — NEW: createPortalSession(userId) → notFound|{url}
  src/http/routes/billing.ts (+.test.ts)      — NEW: POST /billing/portal (authenticated, no body)
  src/app.ts                                  — UPDATE: + billingService in AppDeps; mount /billing
  src/index.ts                                — UPDATE: build billingPortal + billingService (reuse stripe + profilesRepository)
  (services/errors.ts, http/error-handler.ts, shared/errors.ts — NO change; not_found/404 already wired)
  (every createApp({...}) test harness         — UPDATE: + billingService stub, AC16)
packages/extension/
  src/lib/messaging/billing-message.ts        — NEW: billing/manage + BillingManageResponse
  src/lib/messaging/auth-client.ts            — UPDATE: + manageSubscription()
  src/lib/sync/billing-api.ts (+.test.ts)     — NEW: createPortalSession(deps, token) → { ok, url } | failure
  src/entrypoints/background.ts               — UPDATE: + billing/manage handler (runAuthorized → open tab)
  src/components/SidebarAccount.vue           — UPDATE: + "Manage subscription" item (v-if isPro)
  (lib/config.ts — NO change; portal URL comes from the backend)
docs/mvp/considerations.md                    — UPDATE: T-49 (closes Epic 4)
_bmad-output/implementation-artifacts/sprint-status.yaml — UPDATE: story → ready-for-dev (epic-4 already in-progress)
```
**Variances from DD:** (1) DD §5.5 lists `SUPABASE_JWT_SECRET`, but the codebase verifies via **JWKS** (`config.supabaseJwksUrl` / `createRequireAuth`) — a pre-existing documented variance (memory: project uses asymmetric keys), not touched here. (2) The `return_url` value is a deploy decision the DD leaves open ("where Stripe returns the user") — we require a public `https://` URL (Task 0). (3) The optional shared `{ url }` response type is skipped by default (kept client-local) to avoid a `shared` rebuild — record if added.

## References
- [Source: _bmad-output/planning-artifacts/epics.md#Story 4.3] — ACs 1–7 (verbatim above); Epic 4 objective (self-serve manage/cancel without contacting support).
- [Source: _bmad-output/planning-artifacts/epics.md#Story 4.1 / #Story 4.2] — 4.1's webhook already maps the portal-driven cancel event → `canceled`; 4.2 activated the "Go Pro" item this story turns into "Manage subscription" and wired the effective limit + 403 backstop that re-cap a downgraded account.
- [Source: docs/mvp/dd.md#DD-06] — manage/cancel is delegated to the Stripe Customer Portal via `POST /billing/portal` (creates a session from the stored `stripe_customer_id`, returns the one-time URL); cancellation needs no new server logic (the existing webhook handles the resulting event).
- [Source: docs/mvp/dd.md#DD-09] — account UX on the sidebar (popup removed in 3.6); the "Manage subscription" control lives in the account dropdown.
- [Source: docs/mvp/dd.md#5.3 Cards / Profile] — `POST /billing/portal`: for a signed-in user with a `stripe_customer_id`, mint a Customer Portal session + return its URL; writes nothing; a caller with no `stripe_customer_id` gets `not_found`.
- [Source: docs/mvp/dd.md#5.4 Error handling] — code set incl. `not_found` (404) + `service_unavailable` (503); typed domain errors mapped in one `onError` seam.
- [Source: docs/mvp/dd.md#5.5 Configuration] — `STRIPE_PORTAL_RETURN_URL` (where Stripe returns the user after the portal); `STRIPE_SECRET_KEY` also drives portal sessions; fail-fast on missing required vars.
- [Source: docs/mvp/dd.md#6 Data model → profiles] — `subscription_status` (webhook-only) + `stripe_customer_id` (webhook-written, server-internal).
- [Source: docs/mvp/srs.md#4.8 / #6 AC-53, AC-54] — subscribed user opens the Customer Portal from the extension + cancels there; once the cancellation webhook is processed the account reverts to free (cards stay viewable, saves blocked over 100).
- [Source: docs/mvp/urs.md#UN-54 / §management] — "I need to cancel or manage my subscription myself, without contacting support" → open a billing page from the extension.
- [Source: docs/mvp/considerations.md#T-20] — Customer Portal delegation (no in-extension billing UI; the existing webhook handles the resulting event) — this story fulfils it. [#T-47] the 4.1 webhook that handles the cancel event + explicitly forward-references `STRIPE_PORTAL_RETURN_URL` → 4.3. [#T-48] 4.2's Upgrade path + effective-limit wiring + the "Go Pro"→"Manage subscription" hand-off + the `use-foreground-refresh` seam. [#T-5] no archival/grace on downgrade. [#T-32] the env-var pattern.
- [Source: 4-1-stripe-webhook-and-subscription-status.md] — the webhook that maps `customer.subscription.*` → `canceled`; its inject-a-provider-boundary discipline (SDK only in `providers/stripe-webhook-verifier.ts`), MCP-first Task 0, deliberate error classes, and the deferred `STRIPE_PORTAL_RETURN_URL`.
- [Source: 4-2-upgrade-flow.md] — the immediately-prior story: the "Go Pro" item + worker open-tab pattern + `runAuthorized` authed calls + the effective limit + `use-foreground-refresh` that this story extends/verifies; its Dev-Agent-Record patterns apply.
- [Source: packages/backend/src/{index.ts,app.ts,config/env.ts,providers/stripe-webhook-verifier.ts,providers/profiles-repository.ts,services/errors.ts,http/error-handler.ts,http/routes/profile.ts,http/middleware/require-auth.ts}] + [packages/shared/src/errors.ts] — exact backend patterns to mirror/extend.
- [Source: packages/extension/src/{components/SidebarAccount.vue,lib/messaging/upgrade-message.ts,lib/messaging/auth-client.ts,lib/sync/profile-api.ts,lib/sync/cards-api.ts,lib/sync/authed-request.ts,entrypoints/background.ts,stores/auth.ts,lib/config.ts}] — exact extension patterns to mirror/extend.
- [Source: Stripe docs "Integrate the customer portal with the API"] — `billingPortal.sessions.create({ customer, return_url })` → `{ url }`; `return_url` required unless a Dashboard default is set; the portal must be activated/configured in the Dashboard (confirmed via Stripe MCP, 2026-07-08).

## Previous Story Intelligence (4.1/4.2 → 4.3 carry-forward)
- **Branch-per-story.** This story is on `story/4-3-subscription-management-and-cancellation` (off `mvp-code-qa`; baseline `7ea891c`). Keep the story doc + sprint-status change + code on this branch; merge to `mvp-code-qa` only when code-review closes. **Do not commit/push unless Lev explicitly asks** (memory: never auto-commit).
- **This is the LAST story of Epic 4** and the smallest client-touching one — most of the "downgrade" behavior is already built (4.1 webhook + 3.7 profile + 4.2 effective limit). The risk is **rebuilding what exists** (a parallel cancel path, a second refresh seam, surfacing `stripe_customer_id`). Resist it — VERIFY (AC15).
- **MCP-first, verify external state (CLAUDE.md).** Confirm the portal API + the Dashboard-activation prerequisite + the profiles read BEFORE coding (Task 0). Every Epic 3/4 story caught a runtime-vs-typecheck trap this way (e.g. 4.1's bodyLimit, 4.2's count query).
- **Single enforcement boundary (memory).** `subscription_status` keeps exactly one write path (the 4.1 webhook) — this story adds none. The Stripe SDK keeps one boundary per concern (`stripe-webhook-verifier.ts` for verify, the new `stripe-billing-portal.ts` for portal). `stripe_customer_id` has one internal reader (the `BillingService`).
- **Security/robustness over MVP shortcut (memory).** Do the robust version: `not_found` thrown before any Stripe call and kept distinct from a transient 503; the customer id resolved only from the JWT `userId` (never body → no cross-user portal); the SDK unit-mockable behind a provider; a 404 surfaced as a non-blocking notice, never a broken tab.
- **Run the build, not just typecheck (memory).** The worker tab-open + the portal round-trip compile clean and can still fail live (esp. if the Dashboard portal isn't configured). Task 7 (WXT dev + the real Stripe test-mode cancel round-trip, Lev's gate) is the actual gate.
- **Plain-language considerations + document trade-offs (memory).** Keep T-49 in everyday Russian, no anglicisms, consistent with T-47/T-48; record the return-URL/Dashboard prerequisite, the "verify not build" downgrade chain, and the no-archival trade-off.

## Latest tech notes
- **Stripe Customer Portal (confirmed via Stripe MCP, 2026-07-08):** `stripe.billingPortal.sessions.create({ customer, return_url })` returns a session object with a short-lived `url` (`https://billing.stripe.com/...`) the extension opens. `return_url` is **required** unless a Dashboard default is set — we pass `STRIPE_PORTAL_RETURN_URL`. **The portal must be activated + configured in the Dashboard (test-mode sandbox) or `sessions.create` errors** — this is the analogue of 4.2's live-Stripe gate and is Lev's manual setup step. No `client_reference_id` here (that's the checkout/Payment-Link mechanism); the portal is keyed purely by the stored `stripe_customer_id`.
- **The cancel event is already handled — this story adds no cancel logic.** A cancel inside the portal fires `customer.subscription.deleted`/`.updated`, which 4.1's webhook maps to `canceled` (T-47 status mapping: `canceled`/`incomplete_expired`/`paused` → `canceled`). 3.7's `GET /profile` then derives `card_limit: 100` + `isPro: false`; 4.2's effective limit + 403 backstop re-cap; `use-foreground-refresh` surfaces it. The whole downgrade path is pre-built (AC15).
- **No new dependency, no new manifest permission, no new client config.** `stripe` (backend, 4.1) + `browser.tabs.create` (extension, 4.2) already cover it; the portal URL is minted server-side so there is no client env var to add.

## Dev Agent Record

### Agent Model Used

claude-opus-4-8 (bmad-create-story workflow)

### Debug Log References

- Backend boot smoke (dummy env): missing `STRIPE_PORTAL_RETURN_URL` → `[startup] Missing required environment variable(s): STRIPE_PORTAL_RETURN_URL` + exit(1) (AC12 fail-fast, live).
- Backend boot smoke (full dummy env): `Backend running on http://localhost:3999` — the new `billingService` graph (portal provider + service, reusing the single `stripe` instance + `profilesRepository`) constructs without throwing.
- Live route check on the running app: `POST /billing/portal` with no `Authorization` → **401**; with a garbage `Bearer` → **401** (AC8 — the route is mounted in the full app graph and `requireAuth`-gated).

### Completion Notes List

**Story 4.3 implemented — self-serve subscription management/cancellation. LAST story of Epic 4.**

Backend (server-first):
- ✅ **Task 1 — config fail-fast (AC12):** `STRIPE_PORTAL_RETURN_URL` added to `BackendConfig` + `REQUIRED_VARS` + the returned object + `config/env.ts` header comment (the var 4.1 deferred). `env.test.ts` grew a missing-var test + the full-env fixture/assertion. No `.env.example` exists in the repo (env comes from deploy, mirroring the Stripe-secret / `WXT_BACKEND_URL` handling) — nothing to edit there.
- ✅ **Task 2 — repo read + provider + service (AC2/AC3/AC8–11):** `ProfilesRepository.getStripeCustomerId(userId)` (internal-only scoped `select`, NEVER widening `getProfile`/`GetProfileResponse`). New `providers/stripe-billing-portal.ts` — the ONLY Stripe-SDK boundary (`billingPortal.sessions.create`), mirroring `stripe-webhook-verifier.ts`. New `services/billing-service.ts` — SDK-free: null customer id → `notFound` (404, before any Stripe call, outside the store-read try/catch); store-read failure → `serviceUnavailable` (503); Stripe-side failure → `serviceUnavailable` (503). Writes nothing.
- ✅ **Task 3 — route + wiring (AC2/AC3/AC8/AC16):** new `http/routes/billing.ts` (`POST /portal`, no body parse, errors propagate to the single `onError` seam). `app.ts` grew `billingService` in `AppDeps` + mounts `/billing` (the `/webhooks/stripe` bodyLimit exemption untouched). `index.ts` builds `billingPortal`/`billingService` reusing the existing `stripe` (`:79`) + `profilesRepository` (`:67`) — no second Stripe client.

Client:
- ✅ **Task 4 (AC2/AC8/AC13/AC14):** new `lib/messaging/billing-message.ts` (`billing/manage` + `BillingManageResponse`, no signed-out reason). `auth-client.ts` gained `manageSubscription()`. New `lib/sync/billing-api.ts` (`createPortalSession` — POST `/billing/portal`, empty `{}` body, reuses `CardApiDeps`/`parseErrorCode`; `not_found` already whitelisted). `background.ts` gained the `billing/manage` worker branch through `runAuthorized` → `browser.tabs.create(url)`; failure codes map to `not_found`/`unavailable`/`error`. Optional shared `{ url }` type intentionally **skipped** (no `shared` rebuild).
- ✅ **Task 5 (AC1/AC5):** `SidebarAccount.vue` — pro-only "Manage subscription" item (`v-if="authStore.isPro"`, mutually exclusive with the free-only "Go Pro"), `onManageSubscription` mirrors `onGoPro`. The same `isPro` gate reverts pro→"Go Pro"/Upgrade on cancel with no reload.

Tests (Task 6):
- Backend: `billing-service.test.ts` (4 cases: url returned + provider called with resolved id; null id → notFound + provider NOT called; store error → 503; Stripe error → 503). `billing.test.ts` (bare-Hono: 200 `{url}` + userId passed through; notFound → 404; unauth → 401). `profiles-repository.test.ts` grew a `getStripeCustomerId` block. Every `createApp` harness (translate/cards/auth/webhooks fullApp) + every `ProfilesRepository` mock (profiles-service/subscription-service/webhooks integration) grew the new member (AC16). **Backend: 206 tests pass (+11), typecheck clean.**
- Extension: `billing-api.test.ts` (7 cases: 200 `{url}`; POST + auth header + `{}` body; 404→not_found; 401→unauthenticated; 503; 200-without-url→internal; thrown→network_error). **Extension: 297 tests pass (+7), typecheck clean, WXT build clean.**

**Downgrade → free (AC4–AC7/AC15) is VERIFY, not build** — no new code makes a cancel take effect; the 4.1 webhook → 3.7 `GET /profile` → 4.2 effective-limit + 403 backstop + sidebar gate + `use-foreground-refresh` chain already exists. No archival (T-5).

**✅ Lev's manual gate — PASSED live (2026-07-08, real Stripe test-mode):**
1. ✅ Customer Portal activated + configured in the Stripe test-mode Dashboard.
2. ✅ `STRIPE_PORTAL_RETURN_URL=https://www.youtube.com` set on the running backend.
3. ✅ **Live round-trip in Chrome:** pro user → "Manage subscription" opened the portal → cancelled inside it → 4.1's webhook flipped `profiles.subscription_status=canceled` (verified via MCP) → `GET /profile` derived `card_limit:100` + `isPro:false` → sidebar swapped "Manage subscription"→"Go Pro"/Upgrade, counter showed **103/100 + limit-reached**, all **103 cards stayed viewable** (100 seeded via service-role SQL + 3 real), **none archived/deleted** (T-5). **AC4/AC5/AC6/AC7 cleared live.**
   - Note: the portal's default "cancel at period end" keeps `status=active` until the period ends by design — `mapSubscriptionStatus` maps by `sub.status`, so AC4 only fires on the `deleted` event / a canceled-mapping status. Verified by cancelling **immediately** in the Dashboard.

**Remaining Lev gate:** commit + merge to `mvp-code-qa` after code-review. (100 seeded test cards `video_id='seed_test_vid'` still in the DB — cleanup on request.)

### File List

**Backend — new:**
- `packages/backend/src/providers/stripe-billing-portal.ts`
- `packages/backend/src/services/billing-service.ts` (+ `billing-service.test.ts`)
- `packages/backend/src/http/routes/billing.ts` (+ `billing.test.ts`)

**Backend — modified:**
- `packages/backend/src/config/env.ts` (+ `config/env.test.ts`)
- `packages/backend/src/providers/profiles-repository.ts` (+ `profiles-repository.test.ts`)
- `packages/backend/src/app.ts`
- `packages/backend/src/index.ts`
- `packages/backend/src/http/routes/translate.test.ts` (createApp harness + billingService stub)
- `packages/backend/src/http/routes/cards.test.ts` (createApp harness + billingService stub)
- `packages/backend/src/http/routes/auth.test.ts` (createApp harness + billingService stub)
- `packages/backend/src/http/routes/webhooks-stripe.test.ts` (fullApp harness + billingService stub)
- `packages/backend/src/http/routes/webhooks-stripe.integration.test.ts` (ProfilesRepository mock + getStripeCustomerId)
- `packages/backend/src/services/profiles-service.test.ts` (ProfilesRepository mock + getStripeCustomerId)
- `packages/backend/src/services/subscription-service.test.ts` (ProfilesRepository mock + getStripeCustomerId)

**Extension — new:**
- `packages/extension/src/lib/messaging/billing-message.ts`
- `packages/extension/src/lib/sync/billing-api.ts` (+ `billing-api.test.ts`)

**Extension — modified:**
- `packages/extension/src/lib/messaging/auth-client.ts`
- `packages/extension/src/entrypoints/background.ts`
- `packages/extension/src/components/SidebarAccount.vue`

**Docs / tracking — modified:**
- `docs/mvp/considerations.md` (T-49 — closes Epic 4)
- `_bmad-output/implementation-artifacts/sprint-status.yaml` (4.3 → in-progress → review)
- `_bmad-output/implementation-artifacts/4-3-subscription-management-and-cancellation.md` (this story file)

## Change Log

- **2026-07-08** — Story 4.3 implemented (dev-story). Backend: `POST /billing/portal` (authenticated, per-caller) minting a Stripe Customer Portal session from the internal-only `getStripeCustomerId`; SDK contained in the new `stripe-billing-portal.ts` provider boundary; `notFound`/`serviceUnavailable` error classes kept distinct; `STRIPE_PORTAL_RETURN_URL` added to fail-fast config (value = `https://www.youtube.com`, Lev's choice). Client: pro-only "Manage subscription" sidebar item + `billing-message.ts`/`billing-api.ts` + refresh-aware `runAuthorized` worker branch opening the returned URL. Downgrade→free (AC4–AC7) verified as the existing 4.1+3.7+4.2 chain (no new server logic, no archival — T-5). Backend 206 tests (+11), extension 297 tests (+7), both typechecks + WXT build + backend boot smoke + live 401 route check green. T-49 documented (closes Epic 4). Status → review. Live Stripe Dashboard portal activation + real cancel round-trip = Lev's manual gate. On branch `story/4-3-subscription-management-and-cancellation`, baseline `7ea891c`.

## Review Findings

Adversarial 3-layer code review (Blind Hunter / Edge Case Hunter / Acceptance Auditor), 2026-07-08. Acceptance Auditor: **AC1–AC16 all met, no acceptance violations** — the "verify not build" downgrade chain (AC4–AC7/AC15) confirmed present in existing 4.1/3.7/4.2 code. 9 unique findings after dedup; 4 dismissed as noise.

### Decision-needed (RESOLVED 2026-07-08 → patch)

- [x] [Review][Decision] Pro "Manage subscription" failure is silent — no user-visible notice — **Lev's call: surface a visible notice (option b).** Show the failure as the same top-center transient banner (`.degraded` style in `content/App.vue`) used for "Limit reached", auto-dismiss ~3s. Wire via a small ephemeral `flashNotice` in `uiStore` (message + show/auto-clear, mirroring `flashSaveFeedback`'s 3000ms timer) so the nested `SidebarAccount.vue` button can raise the `App.vue` banner without event-drilling. Converted to the patch below.

### Patches (ALL APPLIED 2026-07-08)

- [x] [Review][Patch] Pro "Manage subscription" failure shows no visible notice — added `uiStore.flashNotice` + `flash()` (3s auto-clear, mirrors `flashSaveFeedback`), rendered in `content/App.vue`'s `.degraded` banner; `onManageSubscription` (`SidebarAccount.vue`) now raises it on `{ ok:false }`: `unavailable` → "Subscription management is temporarily unavailable — try again in a moment.", `not_found`/`error` → "Couldn't open subscription management — try again." + `ui.test.ts` flash coverage (2 cases). [packages/extension/src/stores/ui.ts, packages/extension/src/entrypoints/content/App.vue, packages/extension/src/components/SidebarAccount.vue]
- [x] [Review][Patch] `STRIPE_PORTAL_RETURN_URL` now validated as an https URL at load — `loadEnv` throws `EnvValidationError` naming the var if it doesn't parse as `https:` (fail fast at startup, not per-user at click time). + `env.test.ts` (rejects scheme-less/`http`/garbage/`ftp`, accepts valid https). [packages/backend/src/config/env.ts]
- [x] [Review][Patch] `unauthenticated` after a failed refresh now maps to the transient `'unavailable'` bucket (retry later), not the generic `'error'`. [packages/extension/src/entrypoints/background.ts]
- [x] [Review][Patch] 200 with empty-string `url` no longer opens a blank tab — guard is now `typeof json.url !== 'string' || json.url === ''` → `{ ok:false, code:'internal' }`. + `billing-api.test.ts` empty-string case. [packages/extension/src/lib/sync/billing-api.ts]
- [x] [Review][Patch] 503 propagation through the route now tested — `billing.test.ts` asserts a thrown `serviceUnavailable` → 503 `{ error: { code: 'service_unavailable' } }` at the HTTP layer. [packages/backend/src/http/routes/billing.test.ts]

**Verification after fixes:** backend typecheck clean + **209 tests** (was 206, +3); extension typecheck clean + **300 tests** (was 297, +3); WXT build clean.

### Dismissed (noise / handled elsewhere)

- Stripe-side failure always → retryable 503 (incl. non-transient `resource_missing`) — acknowledged deliberate in code comments; customer id only ever comes from a valid Stripe webhook, so invalid-customer is implausible.
- Async `onMessage` reply depends on `return true` — confirmed handled: the existing listener returns `true` at `background.ts:442`, covering the new branch.
- Worker `billing/manage` branch has no automated test — A-08 testing standard deliberately keeps worker glue + Vue manual; `billing-api.ts` + route are covered.
- Whitespace / empty-string / missing-row `stripe_customer_id` divergence — defensive-only; the profiles row always exists (auto-provision trigger, migration 002) and the value is always a valid `cus_…`.
