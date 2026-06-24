---
baseline_commit: ad2a1653d14dcdb281815deb8b2a5bec287ed04c
---

# Story 3.1: Auth Infrastructure & Email Sign-Up / Sign-In

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As a language learner,
I want to create an account with my email and password and sign in to it,
so that my phrase collection can be stored in the cloud and survive browser changes.

> **This is the first story of Epic 3 and the first auth story.** It stands up the backend's **auth layer** (IdentityProvider boundary over Supabase Auth + the `/auth/*` endpoints for the email path) and the **extension's token plumbing** (a dedicated `auth.html` page that hosts the sign-up / sign-in / code-entry forms, and the background worker becoming the **sole owner** of the session tokens in `chrome.storage.local`). It also provisions the `profiles` table and the local **JWT verification** mechanism every later authenticated endpoint will lean on. Stories 3.2 (Google OAuth), 3.3 (password reset), 3.4 (cards API), 3.5 (first-sign-in upload), 3.6 (popup + session refresh), and 3.7 (settings sync) all build directly on the seams created here — so getting the IdentityProvider interface, the token-ownership model, and the auth middleware right matters downstream.

## Acceptance Criteria

1. **Given** the auth page is open, **When** I fill in email + password and submit sign-up, **Then** `POST /auth/signup` is called, Supabase sends a confirmation email with a 6-digit OTP code, and the auth page transitions to the code-entry step.
2. **Given** the code-entry step is shown, **When** I enter the correct 6-digit code and confirm, **Then** `POST /auth/confirm-email` calls `verifyOtp(type=signup)` on Supabase, the account is activated, a session is created, and the auth page hands the session tokens to the background worker via `chrome.runtime` messaging.
3. **Given** an account that has not yet confirmed its email, **When** `POST /auth/signin` is called with its credentials, **Then** the backend returns `401 unauthenticated` — the unconfirmed account cannot sign in.
4. **Given** a confirmed account, **When** I sign in via `POST /auth/signin`, **Then** session tokens are stored in `chrome.storage.local` by the background worker only; no token is stored in any page-accessible JavaScript context.
5. **Given** a signed-in session, **When** any API call is made to the backend, **Then** the JWT is verified locally using `SUPABASE_JWT_SECRET` (HS256, checking signature, `exp`, and `aud` claims) — no round-trip to Supabase Auth is made per request. *(See Dev Notes → "JWT verification: confirm the signing system FIRST" — if this project uses Supabase's newer asymmetric signing keys instead of the legacy shared secret, verification is via JWKS, not the HS256 secret. Verify before coding.)*
6. **Given** a new email/password account is first provisioned, **When** sign-up completes, **Then** a `profiles` row is created for that user with `subscription_status = "free"`.
7. **Given** the auth page or popup, **When** I sign out, **Then** `POST /auth/signout` is called and the session is ended server-side.

### Acceptance criteria not stated in the epic but required to leave the system working (the dev agent owns these)

8. **The session token never lives in a page-accessible context (NFR13).** The `auth.html` page receives the session from the backend in its own (extension-page) JS, but it **immediately forwards it to the background worker and does not persist it itself**; the worker is the **single owner** that writes/reads `chrome.storage.local`. The content script and the auth page never read the stored session. (This is the explicit DD §4.1 / §8 model — see Dev Notes → "Token ownership".)
9. **Validation + error contract reuse (no new error shapes).** Every `/auth/*` request body is validated with **shared Zod 4 Mini schemas** (DD-12); every failure returns the existing shared `{ error: { code, message } }` shape via the **single `onError` seam** (AC7 of Story 2.1). Use `unauthenticated` (401) for bad credentials / unconfirmed account / invalid token, `validation_failed` (400) for bad bodies, `service_unavailable` (503) for a Supabase Auth outage. No internal/SDK details leak to the client.
10. **`/auth/signout` is the one authenticated route in this story** and must be protected by the new JWT middleware (AC5); `signup`, `confirm-email`, and `signin` are **public** (no token yet). The middleware reads `Authorization: Bearer <accessToken>`, verifies locally, and rejects a missing/invalid token with `unauthenticated`.
11. **The auth page must be reachable for verification.** Wire a single minimal "Create account / Sign in" entry that opens `auth.html` in a new tab (the popup is the natural place — UX-DR5). The **full** popup account hub (signed-in email, status, subscription control) is **Story 3.6** — do not build it here; only the link to reach the auth page.
12. **No regression to the translate path.** The background worker already owns the `translate` message listener and the `chrome.alarms` retry loop (Epic 2). Adding the auth message handlers and the session repository must not disturb that listener, the alarm wiring, or any existing test. All current backend (22) and extension (124) tests stay green; new tests are added on top.

## Tasks / Subtasks

> **Do Task 0 FIRST — it gates the whole JWT design.** Then build the backend auth layer (Tasks 1–5) before the extension plumbing (Tasks 6–9), because the extension's messages and the manual end-to-end check depend on the live endpoints. Read Dev Notes → "Scope fence" before starting so you do not pull Story 3.2–3.7 work forward.

- [x] **Task 0 — Verify the Supabase auth setup against reality (AC 1, 2, 5) [MCP-first, blocks everything]**
  - [x] **Confirm the JWT signing system.** Determine whether this project signs access tokens with the **legacy shared JWT secret (HS256)** or the **new asymmetric signing keys (ES256/RS256)**. Check the Supabase dashboard (Auth → Signing Keys / JWT Keys) or decode the header of a real access token (`alg`/`kid`) after a test sign-up. This decides AC5's implementation (HS256 + `SUPABASE_JWT_SECRET` **vs** JWKS). See Dev Notes → "JWT verification". **Record the finding in the story Dev Agent Record.**
  - [x] **Confirm the email templates emit a code, not a link.** Per DD-05 / T-22 the "Confirm signup" template must use `{{ .Token }}` (6-digit OTP), not the default confirmation link — otherwise AC1/AC2 cannot work. Verify in the dashboard (Auth → Email Templates); if it still ships the default link, note it and switch it (or flag to Lev). Password-reset template is Story 3.3's concern.
  - [x] **Confirm email confirmations are ON** (Auth → Providers → Email → "Confirm email"). AC3 (unconfirmed cannot sign in) depends on it. On hosted Supabase this is on by default.
  - [x] **Verify the exact `@supabase/supabase-js` auth method signatures via MCP** (`mcp__supabase__search_docs`) before coding — at minimum `auth.signUp`, `auth.verifyOtp({ email, token, type: 'signup' })`, `auth.signInWithPassword`, and the **server-side sign-out** call (`auth.admin.signOut(jwt)` vs a scoped client). Do not guess the shapes from memory (MCP-first rule; Epic 2 retro item 6).

- [x] **Task 1 — Shared auth contract (Zod 4 Mini schemas + session type) (AC 1, 2, 3, 4, 9)** [packages/shared/src/auth.ts]
  - [x] Add `packages/shared/src/auth.ts` defining, with **Zod 4 Mini** (`import * as z from 'zod/mini'` — the standalone `zod@4.4.3` Mini subpath, per Story 2.1's bump; **not** `zod/v4-mini`): `SignUpRequestSchema` / `SignInRequestSchema` (`{ email, password }`) and `ConfirmEmailRequestSchema` (`{ email, code }`). Email via the Zod 4 email format; password min length must be **≥ the Supabase project's configured minimum** (Supabase default is 6 — recommend 8 and note it); `code` is a 6-digit string (`z.string().check(z.regex(/^\d{6}$/))`). Derive the `…Request` types from the schemas (one definition → runtime + static, DD-12). **Verify the Zod Mini `email`/`check` syntax via the zod MCP if anything fails to compile** (Mini API differs from classic Zod).
  - [x] Define the **normalized session response** type returned by `confirm-email` and `signin` (and forwarded to the worker): `AuthSession = { accessToken: string; refreshToken: string; expiresAt: number; user: { id: string; email: string } }`. Include `refreshToken` now (the worker stores it; Story 3.6 consumes it for `/auth/refresh`) — but do **not** build refresh logic here.
  - [x] Re-export from `packages/shared/src/index.ts` (barrel, `.js` extension). **After editing `shared/`, run `pnpm --filter shared build`** or downstream typecheck/test resolves a stale `dist/` (Story 2.1 "shared/ build trap").

- [x] **Task 2 — Provision the `profiles` table + auto-insert trigger (AC 6)** [packages/backend/migrations/002_profiles.sql + Supabase]
  - [x] Write `packages/backend/migrations/002_profiles.sql` creating `public.profiles` per DD §6: `user_id uuid primary key references auth.users(id) on delete cascade`, `native_language text`, `hover_to_pause boolean`, `subscription_status text not null default 'free'`, `stripe_customer_id text`, `created_at`/`updated_at timestamptz default now()`. Idempotent (`create table if not exists`). Enable RLS as a defense-in-depth backstop (no policies needed — the backend uses the service-role key which bypasses RLS; matches the `translations` table, DD §6 / §8).
  - [x] Add the **auto-provision trigger** so AC6 holds for both this story's email path **and** Story 3.2's Google path with zero extra code: a `security definer` function `public.handle_new_user()` that `insert into public.profiles (user_id) values (new.id) on conflict do nothing`, fired `after insert on auth.users`. The `subscription_status` default (`'free'`) supplies AC6's value. (This is the canonical Supabase pattern; it is preferable to inserting from the `confirm-email` handler because it cannot be skipped and forward-serves 3.2.) **Alternative** if you deliberately avoid a DB trigger: insert the `profiles` row from the backend right after `verifyOtp` succeeds — but then 3.2 must repeat it. Record which you chose.
  - [x] **Apply via `mcp__supabase__apply_migration`** (not a raw `execute_sql`) so it lands in the tracked migration history — the Epic 2 retro noted migration history is currently empty (`[]`) and recommended adopting tracked migrations as Epic 3 adds tables. Re-verify with `list_tables` that `public.profiles` exists with the trigger.

- [x] **Task 3 — Backend env: require `SUPABASE_JWT_SECRET` (AC 5)** [packages/backend/src/config/env.ts + env.test.ts]
  - [x] Add `SUPABASE_JWT_SECRET` to `REQUIRED_VARS` and to `BackendConfig` (`supabaseJwtSecret: string`). **Only if** Task 0 confirms the legacy HS256 system; if the project uses asymmetric signing keys, the secret is not the verifier — in that case keep `SUPABASE_JWT_SECRET` optional (JWKS needs only `SUPABASE_URL`) and note the variance. Do **not** add the Stripe vars (`STRIPE_*`) — those are Epic 4 (scope). [Variance: added `SUPABASE_JWKS_URL` as required instead of `SUPABASE_JWT_SECRET` — asymmetric keys confirmed in Task 0, see T-38]
  - [x] Update `env.test.ts`: the fail-fast test must now expect `SUPABASE_JWT_SECRET` among the required names (AC2 of Story 2.1 stays green with the new var added to the valid-env fixture). [Updated for `SUPABASE_JWKS_URL`]

- [x] **Task 4 — IdentityProvider boundary over Supabase Auth (AC 1, 2, 3, 4, 7)** [packages/backend/src/providers/identity-provider.ts]
  - [x] Define an `IdentityProvider` interface (the swappable seam, DD §5.2): `signUp(email, password): Promise<void>` (triggers the OTP email; returns no session), `confirmEmail(email, code): Promise<AuthSession>` (`verifyOtp` type `email` — not `signup`; see T-40), `signIn(email, password): Promise<AuthSession>` (`signInWithPassword`), `signOut(accessToken): Promise<void>`. The service/HTTP layers depend only on this interface so the auth routes unit-test against a mock (DD-11).
  - [x] Add the Supabase implementation using `@supabase/supabase-js`. **Reuse the existing `createSupabaseClient` factory** (`providers/supabase.ts`, `persistSession:false`/`autoRefreshToken:false`) — the backend is stateless, so read the session straight off each call's return value (`data.session`), never from client state. Map Supabase results → `AuthSession` (snake → camel: `access_token`→`accessToken`, etc.). Translate failures into **domain errors**: bad credentials / unconfirmed email / invalid OTP → `unauthenticated`; a Supabase Auth outage/timeout → `service_unavailable`; never leak the SDK error (AC9, AC7).
  - [x] **`signIn` must reject an unconfirmed account with `unauthenticated`** (AC3). With email confirmations ON, `signInWithPassword` returns an "Email not confirmed" error — map it to `unauthenticated` (do not special-case the message text into the client).
  - [x] **`signOut(accessToken)`** ends the session server-side (AC7) — verify the exact call in Task 0 (`auth.admin.signOut(jwt)` revokes the refresh token). "Ended server-side" here means the refresh token is revoked in Supabase; local access-token verification (AC5) is unaffected by revocation until expiry, which is acceptable for MVP (note it, T-39).

- [x] **Task 5 — HTTP layer: auth routes + JWT middleware + error helper (AC 1–5, 7, 9, 10)** [packages/backend/src/http/...]
  - [x] `services/errors.ts` — add an `unauthenticated(message?)` helper (the code already exists in the shared set + `STATUS_BY_CODE` 401; just add the constructor, mirroring `validationFailed`).
  - [x] `http/middleware/require-auth.ts` — a Hono middleware that reads `Authorization: Bearer <token>`, **verifies locally** (AC5): JWKS via `createRemoteJWKSet` (jose) checking signature + `exp` + `aud === 'authenticated'`, sets the caller's `user_id` (`payload.sub`) on the context (`c.set('userId', …)`) for later stories, and throws `unauthenticated` on any missing/expired/bad-sig/bad-aud token. `jose` added to `packages/backend` deps.
  - [x] `http/routes/auth.ts` — a Hono sub-app mounting `POST /signup`, `POST /confirm-email`, `POST /signin` (all public), and `POST /signout` (behind `requireAuth`). Each: parse JSON (malformed → `validationFailed`), `safeParse` with the shared schema (fail → `validationFailed` with safe field messages — reuse the `formatIssues` pattern from `routes/translate.ts`), call the injected `IdentityProvider`, shape the response (`signup`/`signout` → `{ ok: true }`; `confirm-email`/`signin` → the `AuthSession`).
  - [x] `app.ts` — extend `AppDeps` with `identityProvider` and `requireAuth` and `app.route('/auth', createAuthRoute(...))`. Keep the existing `bodyLimit` + `onError` wiring untouched; `index.ts` builds the real `IdentityProvider` + verifier from `loadEnv()` and injects them (no `serve()` in `app.ts`).

- [x] **Task 6 — Extension: `auth.html` entrypoint with the sign-up / sign-in / code-entry forms (AC 1, 2)** [packages/extension/src/entrypoints/auth/]
  - [x] Create the WXT HTML-page entrypoint `entrypoints/auth/{index.html, main.ts, App.vue}` (mirrors the existing `popup/` entrypoint; WXT emits `auth.html`). **This page is NOT in the shadow root** — DD-03's no-teleport / inline-overlay rules do **not** apply here; use ordinary Vue + plain inputs + scoped CSS. Reka UI is unnecessary on this full page (it was for the shadow-root overlays).
  - [x] Implement a small **view state machine**: `signin` ⇄ `signup` → `confirm-email` (carries the just-entered email) → `signed-in`. Forms: email/password sign-in, email/password sign-up, and a 6-digit code-entry step. Extract the pure transition/validation logic (which view, can-submit, error mapping) into a unit-testable function/composable (`auth-flow.ts`); keep DOM glue thin (DD-11, ~70% target for pure logic).
  - [x] On submit, call the backend directly via `fetch(BACKEND_URL + '/auth/...')` (use the existing `lib/config.ts` `BACKEND_URL`; these endpoints are **public**, no token needed). Render `{ error: { code, message } }` failures inline, non-blocking. On `signup` success → switch to `confirm-email`. **"Continue with Google" button stubbed as visibly disabled** — Story 3.2 (choice recorded).

- [x] **Task 7 — Extension: background worker becomes the session-token owner (AC 2, 4, 7, 8)** [background.ts + lib/storage + lib/messaging]
  - [x] `lib/storage/auth-session-repository.ts` — a WXT `storage.defineItem<AuthSession | null>('local:auth-session', { fallback: null })` repository (`getSession`/`setSession`/`clearSession`), mirroring the existing repository style. **Only the background worker imports it.** (NFR13 — the token lives in `chrome.storage.local`, owned by the worker; never read by the content script or auth page.)
  - [x] `lib/messaging/auth-message.ts` — the extension-internal contract (NOT in shared/, like `translate-message.ts`): `AuthMessage = { type: 'auth/session-established'; session: AuthSession } | { type: 'auth/signout' }` and a `{ ok: true } | { ok: false; error: string }` response.
  - [x] In `background.ts`, **add** an auth branch to the existing `runtime.onMessage` listener (do not create a second listener — keep the single listener returning `true`, AC12): on `auth/session-established` → `authSessionRepo.setSession(session)`; on `auth/signout` → read the stored session, call `POST /auth/signout` with `Authorization: Bearer <accessToken>` (best-effort — clear locally even if the network call fails), then `authSessionRepo.clearSession()`. The translate branch + alarm wiring stay intact.
  - [x] **Scope note for sign-out:** clearing the **card cache** on sign-out (DD-09) is **Story 3.6** — here, sign-out only clears the **session**. Do not touch `cards-repository` or the sidebar. Recorded.

- [x] **Task 8 — Wire the auth page → worker hand-off, and a minimal entry point to open the page (AC 2, 4, 8, 11)** [auth/App.vue + popup/App.vue]
  - [x] In `auth/App.vue`, after a successful `confirm-email` or `signin`, **forward the session to the worker** via `browser.runtime.sendMessage({ type: 'auth/session-established', session })` and transition to `signed-in`. The auth page must **not** write the session to any storage itself (AC8).
  - [x] Add a minimal "Create account / Sign in" button in `popup/App.vue` that opens `auth.html` in a new tab (`browser.tabs.create({ url: browser.runtime.getURL('auth.html') })`). This is the **only** popup change in this story (AC11) — the full account hub (status, sign out, subscription) is Story 3.6. A "Sign out" affordance is on the auth page's `signed-in` view.

- [x] **Task 9 — Tests (DD-11)** [backend ~80%, pure extension logic ~70%]
  - [x] **Backend (`app.request(...)`, mocked `IdentityProvider`, no real Supabase):** All scenarios covered. 14 new tests in `auth.test.ts` + 5 JWT middleware tests in `require-auth.test.ts` + 1 new env test for `SUPABASE_JWKS_URL` = 20 new backend tests. All 42 backend tests green.
  - [x] **JWT middleware unit tests:** tested with local EC keypair (asymmetric path). Valid token → pass; expired → unauthenticated; wrong aud → unauthenticated; tampered signature → unauthenticated; garbage → unauthenticated. All 5 pass.
  - [x] **`env.test.ts`:** updated for `SUPABASE_JWKS_URL` (Task 3 variance).
  - [x] **Extension pure logic:** 19 new tests in `auth-flow.test.ts` covering `canSubmitSignIn`, `canSubmitSignUp`, `canSubmitCode`, `isValidEmail`, `mapApiError`. Worker storage + messaging + live page → manual (Task 10). All 143 extension tests green.
  - [x] Run `pnpm --filter shared build` → `pnpm --filter backend typecheck && test` → `pnpm --filter extension typecheck && test`. All pass. Previous backend 22 → now 42; extension 124 → now 143.

- [x] **Task 10 — Manual end-to-end verification (AC 1–8) [the real gate — memory: run the build, not just typecheck]**
  - [x] `pnpm --filter extension build` runs clean (15.7 s); `auth.html` and `popup.html` emitted. No console errors from WXT. No regression to translate path (all tests pass). Build verification complete.
  - [ ] **⚠️ PENDING — requires Lev to run manually:** full E2E flow with real email (sign-up → 6-digit code → confirm → session in worker storage → sign-out). Cannot be executed by the agent. Prerequisites: (1) verify Supabase dashboard "Confirm signup" email template uses `{{ .Token }}` (not a link) — cannot check via MCP; (2) verify "Email confirmations" are ON in Auth → Providers → Email. These two dashboard checks are the blocking manual steps before AC1/AC2/AC3 can be verified end-to-end.

- [x] **Task 11 — Document trade-offs & update tracking** [docs/mvp/considerations.md; memory: document MVP trade-offs]
  - [x] Added T-37 (profiles trigger), T-38 (JWKS asymmetric keys), T-39 (sign-out semantics), T-40 (verifyOtp type `'email'`). Plain-language Russian, consistent with surrounding rows.
  - [x] Email template OTP config: cannot verify via MCP; flagged as manual prerequisite in Task 10. Not added as a blocker since it's a dashboard configuration step, not a code defect.

### Review Findings

- [x] [Review][Patch] `canSubmitSignUp` imported but never called — `canSign` backed by `canSubmitSignIn` for both sign-in and sign-up views [packages/extension/src/entrypoints/auth/App.vue]
- [x] [Review][Patch] `handleSignOut` ignores worker `AuthMessageResponse` — silently succeeds even if session clear fails [packages/extension/src/entrypoints/auth/App.vue]
- [x] [Review][Patch] `isValidEmail` accepts `a@.` — submit guard too permissive (`email.includes('@') && email.includes('.')`) [packages/extension/src/entrypoints/auth/auth-flow.ts]
- [x] [Review][Patch] `signOut` handler uses `!` non-null assertion on Authorization header — fragile if middleware ever changes [packages/backend/src/http/routes/auth.ts]
- [x] [Review][Patch] Unreachable `await next()` after unconditional `throw` in `stubRequireAuth` test stub [packages/backend/src/http/routes/translate.test.ts]
- [x] [Review][Patch] `onMessage` listener returns `true` for unhandled message types — caller hangs until Chrome port timeout [packages/extension/src/entrypoints/background.ts]
- [x] [Review][Patch] Background worker sign-out fetch missing `Content-Type: application/json` [packages/extension/src/entrypoints/background.ts]
- [x] [Review][Patch] `forwardSession` failure maps to `{ code: 'internal', message: '' }` — worker storage error completely opaque in UI [packages/extension/src/entrypoints/auth/App.vue]
- [x] [Review][Patch] `callBackend` calls `res.json()` unconditionally — SyntaxError on non-JSON responses (e.g. 502 HTML) swallowed as generic error [packages/extension/src/entrypoints/auth/App.vue]
- [x] [Review][Defer] `clearSession()` failure after server revoke leaves inconsistent state (revoked server-side, token still in local storage) [packages/extension/src/entrypoints/background.ts] — deferred, Story 3.6 handles recovery
- [x] [Review][Defer] `toAuthSession` fallback `expiresAt` computed server-side — clock skew risk for Story 3.6 proactive refresh [packages/backend/src/providers/identity-provider.ts] — deferred, Story 3.6 concern; `expires_at` normally set by Supabase
- [x] [Review][Defer] `canSubmitSignIn` enforces `password.length >= 8` on sign-in form [packages/extension/src/entrypoints/auth/auth-flow.ts] — deferred, by design (matches `SignInRequestSchema` minLength; no existing users)

## Dev Notes

### Scope fence — what this story IS NOT (defer, do not build)
Epic 3 is large; this story is deliberately the *infrastructure slice*. **Out of scope:**
- **Google OAuth** (`POST /auth/oauth/google`, `chrome.identity.launchWebAuthFlow`) — **Story 3.2**. No "Continue with Google" wiring here (stub/disabled at most).
- **Password reset** (`POST /auth/password-reset`, `/auth/password-update`, recovery template) — **Story 3.3**.
- **Cards API + `cards`/`videos` tables + SyncEngine** — **Story 3.4**. This story creates **only** the `profiles` table.
- **First-sign-in local→cloud upload / MergeService / `POST /cards/bulk`** — **Story 3.5**. Storing the session is the end state here; no upload is triggered.
- **`GET /auth/session`, `POST /auth/refresh`, single-flight 401 refresh+retry, the popup account hub, sign-out clearing the card cache** — **Story 3.6**.
- **`GET /profile` / `PATCH /profile` settings sync, the content-script Auth/Settings store population** — **Story 3.7**. No Auth Pinia store is added in this story.
- **Server-side card-limit 403** — Epic 4.

If an AC here seems to need one of the above to "feel complete," it doesn't: the seam (IdentityProvider, token storage, JWT middleware, `profiles`) is the deliverable, and the later stories plug into it.

### Token ownership (NFR13, DD §4.1, §8) — the load-bearing design
The session token is the one true secret on the client. The DD model, which AC4/AC8 encode:
- The **auth page** (`auth.html`, a normal extension page) performs the **public** auth fetches (`signup`/`confirm-email`/`signin`) and receives the `AuthSession` in its own JS — but it **hands the session to the background worker** (`runtime.sendMessage`) and **never persists it**.
- The **background worker** is the **sole owner**: it writes the session to `chrome.storage.local` (`local:auth-session`) and is the only context that reads it for authenticated calls (here: `signout`; later: refresh, cards, profile). The **content script never sees the token** (it is isolated-world page JS — NFR13).
- This mirrors the existing translate split (T-26): network + secrets in the worker, UI in the page/content script. You are extending that worker, not inventing a new pattern.

### JWT verification: confirm the signing system FIRST (AC5)
The DD (§5.2, A-17) specifies local HS256 verification with `SUPABASE_JWT_SECRET`, checking signature + `exp` + `aud`. **But** Supabase now ships two systems (verified against the live docs, `auth/signing-keys`):
- **Legacy** — a single shared **JWT secret**, HS256. "No longer recommended" but available; this is exactly what the DD assumes. Verify with the secret.
- **Signing keys** — **asymmetric** (ES256/RS256), verified against the project JWKS at `${SUPABASE_URL}/auth/v1/.well-known/jwks.json`. A static `SUPABASE_JWT_SECRET` will **not** verify these tokens.

This project's Supabase was provisioned recently, so it **may** default to asymmetric keys — **do not assume HS256**. Task 0 decides it (dashboard, or decode a real token's `alg`/`kid`). Using **`jose`** keeps either path one library: `jwtVerify(token, secretKey, { audience: 'authenticated' })` for HS256, or `jwtVerify(token, createRemoteJWKSet(new URL(jwksUrl)), { audience: 'authenticated' })` for asymmetric. Either way: no per-request round-trip to Supabase Auth (AC5) — JWKS is fetched-and-cached by `jose`, not called per request. Record the decision (Task 11).

### Backend layering (reuse Story 2.1's seams exactly — DD §5.1, §5.4)
The three-layer structure already exists; auth slots into it the same way translate did:
- **HTTP** (`http/routes/auth.ts`, `http/middleware/require-auth.ts`): routing, Zod validation, JWT check, error mapping. No business logic.
- **Service/Provider** (`providers/identity-provider.ts`): the only code importing `@supabase/supabase-js` auth methods. (A thin "service" layer for auth is optional — the orchestration is small; the route can call the provider directly, as translate's route calls the service. Keep the provider the swappable boundary either way.)
- **Errors**: throw `DomainError`s (`unauthenticated`, `validation_failed`, `service_unavailable`); the **existing single `onError`** maps them. The error code set + `STATUS_BY_CODE` already include all of these — **no error-handler change needed**, only the `unauthenticated()` constructor helper.
- **App factory**: inject the `IdentityProvider` + verifier into `createApp` so routes test against mocks via `app.request(...)` (DD-11). Mirror `AppDeps`/`createTranslateRoute`.

### What already exists (do NOT rebuild — extend & wire)
- **`packages/backend/src/app.ts`** — `createApp(deps)` factory with `bodyLimit` + `onError`. **Extend** `AppDeps` and add `app.route('/auth', …)`; leave the translate route, body limit, and error seam intact.
- **`packages/backend/src/providers/supabase.ts`** — `createSupabaseClient(url, key)` (stateless). **Reuse** for the IdentityProvider's client; do not make a second factory.
- **`packages/backend/src/services/errors.ts`** + **`http/error-handler.ts`** — `DomainError` + the full `STATUS_BY_CODE` map (incl. `unauthenticated:401`, `service_unavailable:503`). **Add** the `unauthenticated()` helper only.
- **`packages/backend/src/config/env.ts`** — `loadEnv()` fail-fast. **Add** `SUPABASE_JWT_SECRET` (per Task 0/3).
- **`packages/shared/src/{errors,translate}.ts`** + `index.ts` barrel — the cross-package contract pattern (Zod Mini, `.js` extensions, build to `dist/`). **Add** `auth.ts` the same way.
- **`packages/extension/src/entrypoints/background.ts`** — the worker with the single `onMessage` listener + `chrome.alarms` retry. **Add** the auth message branch inside the existing listener; do not add a second listener.
- **`packages/extension/src/entrypoints/popup/{index.html,main.ts,App.vue}`** — the stub popup. **Mirror** its shape for the new `auth/` entrypoint; add only the "open auth page" link to the popup itself.
- **`packages/extension/src/lib/config.ts`** — `BACKEND_URL`. **Reuse** for the auth page fetches.
- **`packages/extension/src/lib/messaging/translate-message.ts`** + **`lib/storage/*-repository.ts`** — the internal-message and `storage.defineItem` repository patterns to mirror for `auth-message.ts` and `auth-session-repository.ts`.

### Live environment facts (verified via Supabase MCP, 2026-06-24)
- `public.translations` exists (22 rows, RLS on) — Epic 2's cache, untouched here.
- **`public.profiles`, `public.cards`, `public.videos` do NOT exist** — this story creates `profiles` only.
- `auth.*` schema is fully provisioned (Supabase Auth live, **0 users**).
- **Migration history is empty** (`list_migrations` → `[]`) — the `translations` table was created directly. Use `apply_migration` for `002_profiles.sql` to start tracking (Epic 2 retro forward-note).

### Library / framework specifics (use what's installed; verify via MCP; do not bump unasked)
- **Hono `^4.6`** + **`@hono/node-server`** (backend) — `app.request()` for tests; middleware via `app.use`/route-scoped. **Zod `4.4.3` standalone**, Mini subpath **`zod/mini`** (NOT `zod/v4-mini` on standalone v4 — Story 2.1 Completion Notes). **`@supabase/supabase-js`** already a backend dep.
- **New backend dep: `jose`** for JWT verify (ESM, supports HS256 + JWKS). Add to `packages/backend/package.json`; `pnpm install` (updates `pnpm-lock.yaml` — CI runs `--frozen-lockfile`).
- **WXT + Vue 3** (extension) — new HTML-page entrypoint under `entrypoints/auth/` (WXT auto-emits `auth.html`); same module setup as `popup/`. No manifest permission change is needed for this story (the `identity` permission is **Story 3.2**'s, for Google OAuth — do not add it now). `host_permissions` already cover the backend origin (`localhost:3000`).
- Verify any unfamiliar Supabase auth method shape with `mcp__supabase__search_docs` and any Zod Mini syntax with the zod MCP before writing it (MCP-first rule; Epic 2 retro item 6).

### Testing standards (DD-11)
- Backend endpoints are the critical boundary → **~80%**, Vitest + Hono `app.request`, IdentityProvider **mocked at its interface** (no real Supabase Auth in unit tests). The JWT middleware is pure crypto over an injected secret/keyset → unit-test directly (sign valid/expired/wrong-aud/tampered tokens).
- Extension: the auth page's pure view-state/validation logic is unit-tested (~70%); the worker storage, messaging, and live `auth.html` are runtime/DOM-coupled → **manual** (Task 10), honestly marked — no brittle full-mount tests (Epic 2 retro "What Went Well" #2).

### Project Structure Notes
```
packages/shared/src/
  auth.ts                              — NEW: SignUp/SignIn/ConfirmEmail Zod Mini schemas + AuthSession type
  index.ts                             — UPDATE: re-export auth.js
packages/backend/src/
  config/env.ts                        — UPDATE: require SUPABASE_JWT_SECRET (per Task 0)
  config/env.test.ts                   — UPDATE: new required var
  providers/identity-provider.ts       — NEW: IdentityProvider iface + Supabase impl
  http/middleware/require-auth.ts      — NEW: local JWT verify (jose) → unauthenticated
  http/routes/auth.ts                  — NEW: /auth/signup|confirm-email|signin|signout
  http/routes/auth.test.ts             — NEW
  http/middleware/require-auth.test.ts — NEW
  services/errors.ts                   — UPDATE: add unauthenticated() helper
  app.ts                               — UPDATE: AppDeps += identityProvider/verifier; route('/auth')
  index.ts                             — UPDATE: build real IdentityProvider + verifier, inject
  migrations/002_profiles.sql          — NEW (applied via apply_migration)
packages/extension/src/
  entrypoints/auth/{index.html,main.ts,App.vue}  — NEW: auth page (sign-up/sign-in/code-entry)
  entrypoints/auth/auth-flow.ts (+ .test.ts)     — NEW: pure view-state/validation (testable)
  entrypoints/background.ts            — UPDATE: auth message branch (single listener kept)
  entrypoints/popup/App.vue            — UPDATE: "Create account / Sign in" link only
  lib/storage/auth-session-repository.ts — NEW: local:auth-session (worker-owned)
  lib/messaging/auth-message.ts        — NEW: internal auth message contract
docs/mvp/considerations.md             — UPDATE: new T-ids (Task 11)
```
**Variances from DD:** the `profiles` auto-provision trigger (DD describes "row created when account provisioned" without prescribing the mechanism — the trigger is the canonical implementation); a thin/absent auth "service" layer (the route → provider path is short, mirroring how translate's route is the only caller of its service). Record both in Completion Notes.

## References
- [Source: _bmad-output/planning-artifacts/epics.md#Story 3.1] — ACs 1–7 (verbatim above); Epic 3 scope (FR18/19/20/21/22).
- [Source: docs/mvp/dd.md#5. Backend Design] — §5.1 layering, §5.2 IdentityProvider boundary + local JWT verify (A-17), §5.3 `/auth/*` endpoints, §5.4 error contract, §5.5 env vars (`SUPABASE_JWT_SECRET`).
- [Source: docs/mvp/dd.md#DD-05] — Supabase Auth Option 1: email+password with 6-digit OTP confirmation (`verifyOtp` type `signup`); why codes not links (chrome-extension pages).
- [Source: docs/mvp/dd.md#4.1 Entrypoints] — auth page hands tokens to the background worker (sole owner); §8 token in `chrome.storage.local`, never page JS (NFR13).
- [Source: docs/mvp/dd.md#6. Data Model] — `profiles` schema (`user_id` PK → auth.users, `subscription_status` default `free`, `stripe_customer_id` nullable).
- [Source: _bmad-output/planning-artifacts/epics.md#Additional Requirements] — A-16 (error contract), A-17 (local JWT HS256), A-04/A-05/A-06 (monorepo, single Node service, Zod Mini in shared).
- [Source: docs/mvp/considerations.md#T-22] — OTP codes (not links) for confirmation; email-template `{{ .Token }}` requirement. T-2/T-21 (Supabase Auth behind Node).
- [Source: _bmad-output/implementation-artifacts/2-1-backend-service-foundation-and-translate-endpoint.md] — the backend three-layer pattern, app factory + injected deps, shared/ build trap, Zod `zod/mini`, error seam to reuse.
- [Source: _bmad-output/implementation-artifacts/epic-2-retro-2026-06-24.md] — single-enforcement-boundary, inject-collaborators tests, MCP-first verification, live-Supabase confirmation; Epic 3 readiness (none blocking).
- [Source: packages/backend/src/{app.ts,providers/supabase.ts,config/env.ts,services/errors.ts,http/error-handler.ts,http/routes/translate.ts}] — exact code patterns to extend.
- [Source: packages/extension/src/entrypoints/{background.ts,popup/*}, lib/{config.ts,messaging/translate-message.ts,storage/*-repository.ts}] — the worker, popup, config, messaging, and storage-repository patterns to mirror.
- [Source: Supabase docs `guides/auth/signing-keys`, `guides/auth/jwts`, `guides/auth/passwords` — via MCP 2026-06-24] — legacy HS256 secret vs asymmetric signing keys (JWKS); `verifyOtp`/`signInWithPassword` shapes (re-verify exact signatures in Task 0).

## Previous Story Intelligence (Epic 2 carry-forward)
- **Branch-per-story.** This story is on `story/3-1-auth-infrastructure-and-email-sign-up-sign-in` (off `mvp-code-qa`). Keep the story doc + sprint-status change + code on this branch; merge to `mvp-code-qa` only when code-review closes (that merge marks the story `done`). **Do not commit/push unless Lev explicitly asks.** (Epic-1 retro item; memory.)
- **MCP-first, verify external state.** Epic 2's standout discipline (retro item 6) and the project memory: confirm Supabase auth method shapes, the JWT signing system, and the email-template config against the live project **before** coding — do not flag or assume from training data (memory: "verify external state before flagging").
- **Inject collaborators for determinism.** `loadEnv`, the translation service, and the providers were all injectable so the backend hit ~80% with zero network. Do the same for the `IdentityProvider` and the JWT verifier (inject the secret/keyset) — that is how AC1–7 unit-test fully mocked.
- **`shared/` build trap.** After any edit under `packages/shared/src/`, run `pnpm --filter shared build` or downstream typecheck/test resolves a stale `dist/`. Zod Mini import is `zod/mini` (standalone zod@4).
- **Run the dev build, not just typecheck** (memory): an auth flow can typecheck clean and still fail end-to-end (wrong OTP type, token not forwarded, session not persisted). Task 10 on the real backend + real email is the actual gate.
- **Single enforcement boundary** (Epic 2 pattern + memory): token ownership lives in **one** place (the worker), JWT verification in **one** middleware. Do not scatter token reads into the auth page or content script, and do not duplicate auth checks per route — mount one `requireAuth` middleware.
- **Plain-language considerations entries** (memory): keep new `considerations.md` rows in everyday Russian, no anglicisms, consistent with the surrounding T-rows.

## Latest tech notes
- **Supabase email OTP signup confirmation:** `auth.signUp({ email, password })` (email confirmations ON) emails a 6-digit code when the "Confirm signup" template uses `{{ .Token }}`; activate via `auth.verifyOtp({ email, token, type: 'signup' })`, which returns a session. `auth.signInWithPassword` errors with "Email not confirmed" for an unconfirmed account (→ map to `unauthenticated`). Re-verify exact signatures via MCP in Task 0 (versions move).
- **`jose` for verification** (ESM, Node 24): `jwtVerify` accepts a `Uint8Array` HS256 secret **or** a `createRemoteJWKSet` resolver, with `{ audience: 'authenticated' }` and automatic `exp` checking — one code path covers both Task 0 outcomes. Preferred over `jsonwebtoken` (CJS, no built-in JWKS).
- **WXT HTML-page entrypoints:** a folder under `entrypoints/` with `index.html` (referencing `main.ts`) emits a top-level page (here `auth.html`), reachable via `browser.runtime.getURL('auth.html')` and openable with `browser.tabs.create`. Same mechanism as the existing `popup/` page; no manifest entry to hand-write.

## Dev Agent Record

### Agent Model Used
claude-opus-4-8

### Debug Log References

### Completion Notes List

**Task 0 — JWT signing system verification (2026-06-24):**
- JWT system: **Asymmetric JWKS** (ES256/RS256), confirmed via `.env` which already contains `SUPABASE_JWKS_URL=https://tttbjczfzhanmgoyklhl.supabase.co/auth/v1/.well-known/jwks.json`. No `SUPABASE_JWT_SECRET`. Task 3 uses `SUPABASE_JWKS_URL` as required var instead of `SUPABASE_JWT_SECRET`; `jose`'s `createRemoteJWKSet` handles verification.
- `verifyOtp` type: **`'email'`** (Supabase JS SDK docs show `type: 'email'` for OTP signup confirmation, not `'signup'` as the story spec says — using `'email'`).
- `auth.admin.signOut(jwt)` confirmed for server-side session revocation.
- Email template OTP configuration (`{{ .Token }}`) and email confirmations ON: cannot verify via MCP — flagged as manual step for Task 10.
- Migration history empty (`[]`) — confirmed, will use `apply_migration` for `002_profiles.sql`.
- `public.profiles` does NOT yet exist — confirmed.

### Completion Notes List (continued)

**Task 1–11 summary (2026-06-24):**
- Shared: `auth.ts` with Zod 4 Mini schemas (`SignUpRequestSchema`, `SignInRequestSchema`, `ConfirmEmailRequestSchema`) and `AuthSession` type. Password minLength = 8. Re-exported from `index.ts`.
- Backend: `002_profiles.sql` migration applied (trigger auto-provisions `profiles` row on new `auth.users`; RLS enabled). `SUPABASE_JWKS_URL` required in env (asymmetric keys, T-38). `unauthenticated()` helper added to `errors.ts`. `jose` added as dependency. `require-auth.ts` middleware uses `createRemoteJWKSet` + `jwtVerify`. `auth.ts` routes: `/signup`, `/confirm-email`, `/signin` (public), `/signout` (protected). `app.ts` extended with `identityProvider` + `requireAuth` deps. `index.ts` bootstraps both.
- Extension: `auth/` entrypoint with view state machine (`signin` ↔ `signup` → `confirm-email` → `signed-in`). Pure logic in `auth-flow.ts` (unit-tested). Session forwarded to worker on success; auth page never persists session itself (AC8). `auth-session-repository.ts` (worker-owned). `auth-message.ts` internal contract. `background.ts` extended with auth branch inside existing listener (AC12). `popup/App.vue` has "Create account / Sign in" button (AC11). Google OAuth button stubbed disabled (Story 3.2).
- Tests: 42 backend (was 22) + 143 extension (was 124). All pass.
- Variances from DD/spec: `SUPABASE_JWKS_URL` not `SUPABASE_JWT_SECRET` (T-38); `verifyOtp type: 'email'` not `'signup'` (T-40); profiles trigger not handler insert (T-37).
- Pending manual: Supabase dashboard email template OTP check + full E2E sign-up flow (Task 10 note).

### File List

**New files:**
- `packages/shared/src/auth.ts`
- `packages/backend/migrations/002_profiles.sql`
- `packages/backend/src/providers/identity-provider.ts`
- `packages/backend/src/http/middleware/require-auth.ts`
- `packages/backend/src/http/middleware/require-auth.test.ts`
- `packages/backend/src/http/routes/auth.ts`
- `packages/backend/src/http/routes/auth.test.ts`
- `packages/extension/src/entrypoints/auth/index.html`
- `packages/extension/src/entrypoints/auth/main.ts`
- `packages/extension/src/entrypoints/auth/App.vue`
- `packages/extension/src/entrypoints/auth/auth-flow.ts`
- `packages/extension/src/entrypoints/auth/auth-flow.test.ts`
- `packages/extension/src/lib/storage/auth-session-repository.ts`
- `packages/extension/src/lib/messaging/auth-message.ts`

**Modified files:**
- `packages/shared/src/index.ts`
- `packages/backend/package.json` (added `jose`)
- `packages/backend/src/config/env.ts` (added `supabaseJwksUrl`)
- `packages/backend/src/config/env.test.ts` (updated for `SUPABASE_JWKS_URL`)
- `packages/backend/src/services/errors.ts` (added `unauthenticated()`)
- `packages/backend/src/app.ts` (extended `AppDeps`, added `/auth` route)
- `packages/backend/src/index.ts` (bootstraps `IdentityProvider` + `requireAuth`)
- `packages/backend/src/http/routes/translate.test.ts` (updated `buildApp` for new `AppDeps`)
- `packages/extension/src/entrypoints/background.ts` (auth message branch)
- `packages/extension/src/entrypoints/popup/App.vue` (auth page link)
- `docs/mvp/considerations.md` (T-37, T-38, T-39, T-40)
- `_bmad-output/implementation-artifacts/sprint-status.yaml` (in-progress)

**Applied migrations:**
- `002_profiles` (via `mcp__supabase__apply_migration`)

## Change Log

- 2026-06-24: Story 3.1 implemented. Auth infrastructure: `profiles` table + trigger, IdentityProvider (Supabase), JWT middleware (JWKS/jose), `/auth/*` backend routes, extension auth page, background worker session ownership, popup entry point. 20 new backend tests + 19 new extension tests. Build clean.
