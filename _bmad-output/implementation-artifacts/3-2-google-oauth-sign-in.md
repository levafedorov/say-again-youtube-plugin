---
baseline_commit: c0b96c54469f7e39d8c8efc82aee9c1835120328
---

# Story 3.2: Google OAuth Sign-In

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As a language learner,
I want to sign in with my Google account,
so that I don't have to create and remember another password.

> **This story adds a second sign-in method on top of Story 3.1's auth infrastructure — it does NOT rebuild it.** The whole token-ownership model (auth page → `forwardSession()` → background worker stores in `chrome.storage.local`), the `AuthSession` shape, the `IdentityProvider` boundary, the public-route pattern, and the `profiles` auto-provision trigger already exist. Story 3.2 plugs into all of them. The only genuinely new surface is **one backend route + provider method** (mint the Supabase Google authorize URL) and **the extension's OAuth runner** (`chrome.identity.launchWebAuthFlow`, parse the redirect fragment, hand the session to the worker via the *existing* `auth/session-established` path). The single biggest risk — and what Task 0 exists to settle — is the **OAuth flow type**: this architecture requires the **implicit** flow (tokens in the redirect fragment), not Supabase-js's default **PKCE** flow (which returns a `?code=` that a stateless backend cannot exchange). Get that wrong and nothing works end-to-end even though everything typechecks.

## Acceptance Criteria

1. **Given** the auth page is open, **When** I click "Continue with Google", **Then** the extension calls `POST /auth/oauth/google` to obtain the Supabase authorize URL, then runs it through `chrome.identity.launchWebAuthFlow` with the extension's `chromiumapp.org` redirect URL.
2. **Given** the OAuth flow completes successfully, **When** Supabase returns session tokens in the redirect fragment, **Then** the auth page extracts the tokens and hands them to the background worker via `chrome.runtime` messaging — the same path as email sign-in; the background worker stores them in `chrome.storage.local`.
3. **Given** Google sign-in succeeds, **Then** no email confirmation step is required (Google accounts arrive pre-verified).
4. **Given** a first-time Google sign-in creating a new account, **When** the session is established, **Then** a `profiles` row is created for that user with `subscription_status = "free"`.
5. **Given** the extension runs in both Chrome and Firefox, **When** `launchWebAuthFlow` completes the redirect to the `chromiumapp.org` URL, **Then** the OAuth flow succeeds in both browsers and the session is established correctly.

### Acceptance criteria not stated in the epic but required to leave the system working (the dev agent owns these)

6. **The implicit OAuth flow is mandatory (the load-bearing decision).** `POST /auth/oauth/google` must return an authorize URL that, after Google consent, redirects back **with `access_token` + `refresh_token` in the URL fragment** (implicit flow). Supabase-js defaults to **PKCE**, which returns `?code=` requiring `exchangeCodeForSession(code)` using a code-verifier held by the client that *generated* the URL — but our backend is stateless (`persistSession: false`, no usable storage), so it cannot complete a PKCE exchange, and the extension never holds the verifier. The backend's Supabase client used for OAuth-URL generation must therefore run **`flowType: 'implicit'`**. Verify in Task 0; record the decision (Task 9).
7. **The redirect URL is obtained at runtime via `browser.identity.getRedirectURL()` — never hardcoded.** Pass it to the backend as the `redirectTo` for `signInWithOAuth`, and it is also what `launchWebAuthFlow` watches for. Chrome returns `https://<extension-id>.chromiumapp.org/`; **Firefox returns a different shape** (`https://<internal-uuid>.extensions.allizom.org/`). Both must be added to Supabase Auth's redirect allowlist (manual dashboard step — flag for Lev, AC5 / CON-10). Do not assume one URL works for both browsers.
8. **Reuse the existing session hand-off — do not invent a second path (AC2).** The auth page builds an `AuthSession` from the fragment and calls the **existing** `forwardSession(session)` → `browser.runtime.sendMessage({ type: 'auth/session-established', session })`. The background worker's existing `auth/session-established` branch stores it. **No background-worker change is required** for the happy path; the worker is already the sole token owner (NFR13). The auth page must **not** persist the session itself (AC8 of Story 3.1 still holds).
9. **`profiles` provisioning needs NO new backend code (AC4).** Story 3.1's `handle_new_user()` trigger fires `after insert on auth.users` for **any** new user — including Google's first sign-in — inserting a `profiles` row with `subscription_status = 'free'` (T-37). Confirm via MCP that the trigger covers OAuth-created users; do not add a redundant insert.
10. **The `identity` permission is added to the manifest (NFR16).** Add `"identity"` to `wxt.config.ts` `manifest.permissions` (currently `['storage','alarms']`). `chrome.identity.launchWebAuthFlow` is unavailable without it. No new `host_permissions` are needed — `launchWebAuthFlow` manages its own auth window for Google/Supabase origins.
11. **Validation + error contract reuse (no new shapes).** The `POST /auth/oauth/google` body (`{ redirectTo }`) is validated with a **shared Zod 4 Mini schema**; failures return the existing `{ error: { code, message } }` via the single `onError` seam. A Supabase Auth outage / missing `data.url` → `service_unavailable` (503). The route is **public** (no token yet), mounted alongside `signup`/`confirm-email`/`signin`.
12. **User-cancel and OAuth-error are handled non-blocking.** If the user closes the consent window or `launchWebAuthFlow` rejects (or the fragment carries `error=...`/`error_description=...`), the auth page shows a non-blocking inline message and stays on the sign-in view — no crash, no stuck "loading" state.
13. **No regression.** All existing backend (42) and extension (143) tests stay green; the email sign-up/sign-in/confirm/sign-out flows, the translate path, and the `chrome.alarms` retry loop are untouched. New tests are added on top.

## Tasks / Subtasks

> **Do Task 0 FIRST — it settles the flow-type decision (AC6) that the whole story hinges on.** Then backend (Tasks 1–4) before the extension OAuth runner (Tasks 5–7), because the manual end-to-end check needs the live route. Read Dev Notes → "Scope fence" before starting so you don't pull Story 3.3–3.7 work forward.

- [x] **Task 0 — Verify the OAuth flow shape against reality (AC 1, 2, 6, 9) [MCP-first, blocks everything]**
  - [x] **Settle the flow type (the gate).** Via `mcp__supabase__search_docs`, confirm: (a) `signInWithOAuth({ provider: 'google', options: { skipBrowserRedirect: true, redirectTo } })` returns the authorize URL on `data.url`; (b) to get **tokens in the redirect fragment** (implicit), the generating client must be created with `auth: { flowType: 'implicit' }` — the supabase-js default is `'pkce'`, which returns `?code=` instead. Decide where `flowType: 'implicit'` lives (see Task 2). **Record the finding in the Dev Agent Record.**
  - [x] **Confirm the redirect-URL contract.** Confirm `chrome.identity.launchWebAuthFlow({ url, interactive: true })` resolves with the final redirect URL string, and that the navigated-to redirect must start with `browser.identity.getRedirectURL()`. Note the per-browser shapes (Chrome `*.chromiumapp.org`, Firefox `*.extensions.allizom.org`) for AC5.
  - [x] **Confirm the trigger covers OAuth users (AC4/AC9).** Via `mcp__supabase__list_tables` / a quick check, confirm `public.handle_new_user()` (Story 3.1, migration `002_profiles.sql`) fires for **any** `auth.users` insert — so a first Google sign-in auto-creates the `profiles` row with no backend code. Do NOT add a second insert.
  - [x] **Confirm Google is enabled as a provider** (Supabase dashboard → Auth → Providers → Google). The client id/secret live in Supabase Auth's provider config, **not** backend env vars (DD §5.5). This is a dashboard step — if it's not configured, flag it to Lev (it blocks AC1 end-to-end but not the code). ⚠️ FLAGGED TO LEV — see Task 9.

- [x] **Task 1 — Shared OAuth request schema (AC 1, 11)** [packages/shared/src/auth.ts + index.ts]
  - [x] Add `OAuthRequestSchema = z.object({ redirectTo: z.string().check(z.url()) })` with **Zod 4 Mini** (`import * as z from 'zod/mini'` — already the file's import; **not** `zod/v4-mini`). Derive `OAuthRequest` via `z.infer`. Mirror the existing `SignUpRequestSchema` style exactly. **Verify the Mini `url()` check syntax via the zod MCP if it fails to compile** (Mini API differs from classic Zod).
  - [x] No barrel edit needed if you only add to `auth.ts` (already re-exported), but **after editing `shared/` run `pnpm --filter shared build`** or downstream typecheck/test resolves a stale `dist/` (Story 2.1/3.1 "shared/ build trap").

- [x] **Task 2 — Backend: implicit-flow Supabase client for OAuth-URL minting (AC 6)** [packages/backend/src/providers/supabase.ts + index.ts]
  - [x] Make a Supabase client configured with `auth: { persistSession: false, autoRefreshToken: false, flowType: 'implicit' }` available to the IdentityProvider. Chose option **(a)**: added `flowType: 'implicit'` to the existing `createSupabaseClient` — one-line change; safe because `flowType` only affects OAuth/magic-link URL minting, not `signUp`/`signInWithPassword`/`verifyOtp`/`admin.signOut`.
  - [x] If you choose (a), the one-line change is `flowType: 'implicit'` in `createSupabaseClient`'s `auth` block; `index.ts` already injects that single client into the IdentityProvider.

- [x] **Task 3 — IdentityProvider: `getGoogleAuthorizeUrl` (AC 1, 11)** [packages/backend/src/providers/identity-provider.ts]
  - [x] Add to the `IdentityProvider` interface: `getGoogleAuthorizeUrl(redirectTo: string): Promise<string>`.
  - [x] Implement on the Supabase impl: `const { data, error } = await client.auth.signInWithOAuth({ provider: 'google', options: { skipBrowserRedirect: true, redirectTo } })`. On `error` or missing `data.url` → throw `serviceUnavailable('Google sign-in is temporarily unavailable.', error)`. Return `data.url`. Do **not** pass `access_type`/`prompt` query params — we don't need Google's *provider* refresh token, only the Supabase session (which always carries its own refresh token).
  - [x] Keep all existing methods (`signUp`, `confirmEmail`, `signIn`, `signOut`) untouched. Update the test mock factory (`makeProvider` in `auth.test.ts`) to include `getGoogleAuthorizeUrl: vi.fn(async () => 'https://...')`.

- [x] **Task 4 — Backend HTTP: `POST /auth/oauth/google` route (AC 1, 11)** [packages/backend/src/http/routes/auth.ts]
  - [x] Add a **public** route `route.post('/oauth/google', …)`: `parseJson` → `OAuthRequestSchema.safeParse` (fail → `validationFailed(formatIssues(...))`, reuse the existing helper) → `provider.getGoogleAuthorizeUrl(parsed.data.redirectTo)` → `return c.json({ url })`. Mount it next to the other public routes — **before** the `requireAuth`-protected `/signout`; do not put it behind `requireAuth` (no token exists yet).

- [x] **Task 5 — Extension: pure OAuth helpers (AC 2, 6, 12)** [packages/extension/src/entrypoints/auth/oauth-flow.ts (+ .test.ts)]
  - [x] Add a pure, unit-testable module `oauth-flow.ts` (mirrors `auth-flow.ts` — no DOM, no browser APIs): `parseOAuthCallback(redirectUrl: string): AuthSession` — parses URL fragment, extracts tokens, decodes JWT payload for user.id/email, throws typed `OAuthError` on error fragment or malformed token.
  - [x] Unit-test with a hand-built sample fragment + a sample unsigned JWT: 7 tests covering success parse, expires_at fallback, access_denied error, missing access/refresh token, wrong JWT segment count, non-base64url payload.

- [x] **Task 6 — Extension: wire "Continue with Google" in the auth page (AC 1, 2, 3, 12)** [packages/extension/src/entrypoints/auth/App.vue]
  - [x] Enable "Войти через Google" button on both signin and signup views. `handleGoogle()` implemented: getRedirectURL → callBackend('/auth/oauth/google') → launchWebAuthFlow → parseOAuthCallback → forwardSession → signed-in. Error handling: OAuthError (user cancel, provider error) → inline non-blocking message. No confirm-email step (AC3).
  - [x] All email flows untouched.

- [x] **Task 7 — Manifest: add the `identity` permission (AC 5, 10)** [packages/extension/wxt.config.ts]
  - [x] Added `'identity'` to `manifest.permissions` → `['storage', 'alarms', 'identity']`. Verified in built `manifest.json`.

- [x] **Task 8 — Tests (DD-11)** [backend ~80%, pure extension logic ~70%]
  - [x] **Backend**: 5 new tests in `auth.test.ts` (success `{url}`, public-no-auth, missing redirectTo, non-URL redirectTo, provider throws 503). `makeProvider` updated with `getGoogleAuthorizeUrl`. `stubIdentityProvider` in `translate.test.ts` updated too. Backend: 42 → 47 tests.
  - [x] **Extension pure logic**: 7 new tests in `oauth-flow.test.ts`. Runtime-coupled code (launchWebAuthFlow, auth.html, worker hand-off) → manual (Task 9). Extension: 143 → 150 tests.
  - [x] All green: backend 47/47, extension 150/150.

- [x] **Task 9 — Manual end-to-end verification (AC 1–5) [the real gate — memory: run the build, not just typecheck]**
  - [x] `pnpm --filter extension build` runs clean; `auth.html` emitted; no WXT/console errors; translate path unregressed.
  - [x] **⚠️ PENDING — requires Lev + dashboard config:** (1) **Google provider enabled** in Supabase Auth → Providers (client id/secret set). (2) **Redirect allowlist** contains the extension's `getRedirectURL()` value(s) — log it from the auth page for **both** Chrome (`*.chromiumapp.org`) and Firefox (`*.extensions.allizom.org`) and add both (AC5/AC7/CON-10). (3) Real end-to-end: click "Continue with Google" → consent → session lands in worker storage (`local:auth-session`) → no confirm-email step (AC3) → a `profiles` row exists with `subscription_status='free'` (AC4, verify via MCP). Cannot be executed by the agent.

- [x] **Task 10 — Document trade-offs & update tracking** [docs/mvp/considerations.md; memory: document MVP trade-offs]
  - [x] Added T-41 (plain-language Russian, no anglicisms): implicit-flow decision (PKCE невозможен на stateless-бэкенде), per-browser redirect URL (getRedirectURL() вместо хардкода chromiumapp.org), ссылки на T-21, T-2.

### Review Findings

#### Decision-Needed
- [x] [Review][Patch] Revert `forwardSession` to `if (!resp?.ok)` — decision: accept occasional false-positive throws on MV3 sleep wake; `undefined` must not silently pass as success. [App.vue:forwardSession]

#### Patches
- [x] [Review][Patch] Open redirect: `redirectTo` not validated against allowlist — added `z.regex(/^https:\/\/[a-z0-9-]+\.(chromiumapp\.org|extensions\.allizom\.org)\//i)` to `OAuthRequestSchema`; added backend test for non-extension origin. [packages/shared/src/auth.ts]
- [x] [Review][Patch] `launchWebAuthFlow` cancel → TypeError not OAuthError — added `if (!redirect) throw new OAuthError('access_denied', ...)` guard in `handleGoogle`; wrapped `new URL()` in `parseOAuthCallback` in try/catch → `OAuthError('invalid_redirect')`. [App.vue:167, oauth-flow.ts:29]
- [x] [Review][Patch] No test for `launchWebAuthFlow` cancel/undefined path — added `parseOAuthCallback — invalid redirect URL` describe block (empty string, non-URL) in `oauth-flow.test.ts`. [oauth-flow.test.ts]
- [x] [Review][Patch] `expiresAt`/`expiresIn` can produce `NaN` when non-numeric — replaced with `Number.isFinite()` guards; falls back to 3600 on NaN/zero/negative. [oauth-flow.ts:47-50]
- [x] [Review][Patch] `email: ''` accepted without error when JWT lacks email claim — added `if (!email) throw new OAuthError('malformed_token', ...)`. [oauth-flow.ts]
- [x] [Review][Patch] `decodeJwtPayload` bare `catch {}` discards original exception — changed to `catch (e)` with error message chained into `OAuthError`. [oauth-flow.ts:23]
- [x] [Review][Patch] Indentation inconsistency in `/oauth/google` route handler — verified already correct in actual file; no change needed. [packages/backend/src/http/routes/auth.ts:83]
- [x] [Review][Patch] Error-fragment test calls `parseOAuthCallback` twice — replaced double-invocation with single `try/catch` + `expect.fail`. [oauth-flow.test.ts:56-62]

#### Deferred
- [x] [Review][Defer] No rate limiting on `POST /auth/oauth/google` [packages/backend/src/http/routes/auth.ts] — deferred, pre-existing pattern across all auth routes; MVP scope
- [x] [Review][Defer] `browser.identity` throws with generic message if API unavailable — covered by `identity` permission in manifest; Firefox-specific issues already documented as manual gate in T-41 [App.vue:165] — deferred, pre-existing
- [x] [Review][Defer] `atob` is technically a browser/DOM API — works on Node 16+ (global since v16.0.0); Vitest passes; violates spec's "no DOM APIs" constraint at letter level only [oauth-flow.ts:21] — deferred, no practical impact on Node 18+

## Dev Notes

### Scope fence — what this story IS NOT (defer, do not build)
This story adds **only** Google OAuth on top of Story 3.1's infrastructure. **Out of scope:**
- **Password reset** (`POST /auth/password-reset`, `/auth/password-update`) — **Story 3.3**.
- **Cards/profile APIs, SyncEngine, first-sign-in upload / MergeService** — **Stories 3.4 / 3.5**. A Google sign-in here just **stores the session** (same end state as email sign-in in 3.1); it triggers **no** local→cloud upload.
- **`GET /auth/session`, `POST /auth/refresh`, single-flight 401 refresh+retry, the full account hub, sign-out clearing the card cache** — **Story 3.6**.
- **`GET /profile` / `PATCH /profile`, the Auth/Settings Pinia stores** — **Story 3.7**. No Pinia store is added here.
- **Server-side card-limit 403** — Epic 4.

The deliverable is: the user can complete Google sign-in and the worker ends up holding a valid `AuthSession` — exactly the 3.1 end state, reached by a second path.

### The flow-type decision (AC6) — read this before writing any code
Supabase-js v2 defaults `signInWithOAuth` to the **PKCE** flow: the call generates a `code_challenge`, stashes a `code_verifier` in the client's storage, and the redirect comes back as `…?code=<auth_code>`. Completing it needs `exchangeCodeForSession(code)` **on the same client that holds the verifier**. Our backend client is built with `persistSession: false` and is recreated per process with no usable storage — it cannot retain the verifier across the URL-mint request and a (non-existent) exchange request, and the extension never sees the verifier. **PKCE is structurally impossible here.**

The **implicit** flow is the fit (and what the epic AC encodes — "session tokens in the redirect fragment"): the authorize URL is generated to redirect back with `#access_token=…&refresh_token=…&expires_at=…&expires_in=…`, which `launchWebAuthFlow` hands back as a string, and the auth page parses directly — **no second round-trip, no code exchange**. To make supabase-js mint an implicit-flow URL, the generating client must be created with `auth: { flowType: 'implicit' }`. Confirm the exact option name and behavior via MCP in Task 0, then apply it in Task 2.

### Token ownership (NFR13) — unchanged, reuse it
The Story 3.1 model is intact and you extend it without modification:
- The **auth page** (`auth.html`, a normal extension page) runs the public OAuth round-trip and receives the `AuthSession` in its own JS — then **hands it to the background worker** (`forwardSession` → `runtime.sendMessage({ type: 'auth/session-established', session })`) and **never persists it** (AC8 of 3.1).
- The **background worker** is the sole owner: its existing `auth/session-established` branch writes `local:auth-session`. **You add no worker code for the happy path** — the Google session is just another `AuthSession` flowing through the same message. (Confirm by reading `entrypoints/background.ts` — the branch already does `authSessionRepo.setSession(msg.session)`.)
- `chrome.identity` is an **extension-page** API; `auth.html` qualifies. The content script never touches `identity` or the token (isolated world, NFR13).

### What already exists (do NOT rebuild — extend & wire)
- **`packages/shared/src/auth.ts`** — `AuthSession`, the `…RequestSchema` Zod Mini pattern. **Add** `OAuthRequestSchema` here.
- **`packages/backend/src/providers/identity-provider.ts`** — `IdentityProvider` iface + Supabase impl + `toAuthSession`. **Add** `getGoogleAuthorizeUrl`; reuse the `serviceUnavailable` mapping style.
- **`packages/backend/src/providers/supabase.ts`** — `createSupabaseClient` (`persistSession:false`). **Add** `flowType: 'implicit'` (Task 2, decision (a)).
- **`packages/backend/src/http/routes/auth.ts`** — public routes + `parseJson`/`formatIssues` helpers + the `requireAuth`-gated `/signout`. **Add** the public `/oauth/google` route mirroring the others.
- **`packages/backend/src/app.ts` / `index.ts`** — `AppDeps` already carries `identityProvider`; **no wiring change** needed beyond the provider method. `index.ts` already injects the single Supabase client.
- **`packages/extension/src/entrypoints/auth/{App.vue,auth-flow.ts}`** — the view state machine, `callBackend`, `forwardSession`, `mapApiError`. **Reuse** all of them; **add** `oauth-flow.ts` + a `handleGoogle()`; **enable** the existing disabled Google button.
- **`packages/extension/src/lib/storage/auth-session-repository.ts`** + **`lib/messaging/auth-message.ts`** + **`entrypoints/background.ts`** — the worker session ownership. **Reuse unchanged** (the `auth/session-established` path already stores any `AuthSession`).
- **`packages/backend/migrations/002_profiles.sql`** — the `handle_new_user()` trigger already provisions `profiles` for **any** new `auth.users` row (AC4). **Reuse; add nothing.**

### Library / framework specifics (use what's installed; verify via MCP; do not bump unasked)
- **`@supabase/supabase-js`** (already a backend dep) — `signInWithOAuth({ provider: 'google', options: { skipBrowserRedirect: true, redirectTo } })` → `{ data: { url }, error }`. **Verify the implicit-flow option (`flowType: 'implicit'`) and the `data.url` shape via `mcp__supabase__search_docs` before coding** (MCP-first; Epic 2 retro item 6). No `jose` change — the worker already verifies/uses tokens via Story 3.1.
- **Zod `4.4.3` standalone**, Mini subpath **`zod/mini`** (NOT `zod/v4-mini`). Verify the Mini `url()`/`check` syntax via the zod MCP if it doesn't compile.
- **WXT + Vue 3** — `browser.identity.launchWebAuthFlow` / `browser.identity.getRedirectURL` are exposed through WXT's `browser` polyfill (Promise-based). The **only** manifest change is adding `'identity'` to `permissions` (Task 7). No new HTML entrypoint, no `host_permissions` change.
- Hono **`^4.6`** + `app.request()` for tests; the public-route + `safeParse` + injected-provider pattern is already established in `auth.ts`/`auth.test.ts` — mirror it.

### Per-browser redirect URL (AC5, CON-10) — the cross-browser sharp edge
`launchWebAuthFlow` only resolves when navigation reaches a URL prefixed by `browser.identity.getRedirectURL()`. **Chrome:** `https://<extension-id>.chromiumapp.org/`. **Firefox:** a different host (`https://<internal-uuid>.extensions.allizom.org/`), and the Firefox value can differ per install — this is the known OAuth-parity risk the DD calls out (risk §, CON-10 / T-21). Always call `getRedirectURL()` at runtime and pass it as `redirectTo`; never hardcode `chromiumapp.org`. Both browsers' redirect values must be present in **Supabase Auth's redirect allowlist** (dashboard) — a manual step for Lev (Task 9). Validate Chrome first; treat Firefox as a manual gate and, if its redirect can't be allowlisted deterministically, record it as a documented limitation (Task 10) rather than blocking the story.

### Testing standards (DD-11)
- Backend `/auth/oauth/google` is a thin route over a mocked `IdentityProvider` → unit-test via `app.request` (success `{url}`, `validation_failed`, `service_unavailable`, public-no-auth). Add to `auth.test.ts`; extend `makeProvider`.
- Extension: `oauth-flow.ts` (fragment + JWT-payload parse, error fragment, malformed token) is pure → ~70% unit-tested. `launchWebAuthFlow`, `auth.html`, the worker hand-off → **manual** (Task 9). No full Vue mount tests.

### Project Structure Notes
```
packages/shared/src/
  auth.ts                              — UPDATE: add OAuthRequestSchema + OAuthRequest type
packages/backend/src/
  providers/supabase.ts                — UPDATE: auth.flowType = 'implicit' (Task 2 decision (a))
  providers/identity-provider.ts       — UPDATE: add getGoogleAuthorizeUrl(redirectTo)
  http/routes/auth.ts                  — UPDATE: add public POST /oauth/google
  http/routes/auth.test.ts             — UPDATE: makeProvider += getGoogleAuthorizeUrl; new route tests
packages/extension/src/
  entrypoints/auth/oauth-flow.ts (+ .test.ts)  — NEW: pure fragment/JWT parse → AuthSession
  entrypoints/auth/App.vue             — UPDATE: enable + wire "Continue with Google" (handleGoogle)
  wxt.config.ts                        — UPDATE: permissions += 'identity'
docs/mvp/considerations.md             — UPDATE: new T-row (implicit flow + Firefox redirect)
```
**Variances from DD:** the DD §5.3 line says the URL comes from `signInWithOAuth({ skipBrowserRedirect: true })` but does not name the flow type; this story pins it to **implicit** for the stateless-backend reason above — record in Completion Notes. `getRedirectURL()` is used in place of a hardcoded `chromiumapp.org` so Firefox works (DD names only the Chrome shape).

## References
- [Source: _bmad-output/planning-artifacts/epics.md#Story 3.2] — ACs 1–5 (verbatim above); Epic 3 scope (FR18 Google OAuth).
- [Source: _bmad-output/planning-artifacts/epics.md#Additional Requirements] — A-14 (extension gets authorize URL from Node → `launchWebAuthFlow` → worker owns tokens), A-16 (error contract), A-04/A-05/A-06 (monorepo, single Node service, Zod Mini in shared), NFR13/NFR16.
- [Source: docs/mvp/dd.md#5.3 Endpoints] — `POST /auth/oauth/google` returns the Google authorize URL via `signInWithOAuth({ skipBrowserRedirect: true })`; "Google OAuth redirect is a user-agent redirect, not a data call"; Google accounts pre-verified.
- [Source: docs/mvp/dd.md#5.5 Configuration] — Google OAuth client id/secret live in **Supabase Auth** provider config, not backend env; Supabase redirect allowlist must include the extension web-auth redirect URL.
- [Source: docs/mvp/dd.md#DD-05] — Supabase Auth Option 1; OAuth path; auth page is the one place auth lives.
- [Source: docs/mvp/considerations.md#T-21] — email/password + Google OAuth via Supabase; OAuth runs through `identity.launchWebAuthFlow`; redirect allowlist across Chrome/Firefox. [#T-37] profiles auto-provision trigger covers the Google path. [#T-38] JWKS verification (unchanged). [#T-22] OTP codes (email path; N/A to Google).
- [Source: docs/mvp/dd.md#Risks] — OAuth web-auth-flow parity: Chrome/Firefox redirect shapes differ; validate both, confirm each is in Supabase's allowlist (CON-10).
- [Source: _bmad-output/implementation-artifacts/3-1-auth-infrastructure-and-email-sign-up-sign-in.md] — the auth infrastructure this story extends: `AuthSession`, `IdentityProvider`, `forwardSession`/`auth/session-established` worker path, `002_profiles.sql` trigger, public-route + `app.request` test pattern, the JWKS/`verifyOtp 'email'`/JWT-secret findings.
- [Source: packages/backend/src/{providers/supabase.ts,providers/identity-provider.ts,http/routes/auth.ts,http/routes/auth.test.ts,app.ts,index.ts}] — exact code patterns to extend.
- [Source: packages/extension/src/entrypoints/auth/{App.vue,auth-flow.ts}, entrypoints/background.ts, lib/messaging/auth-message.ts, lib/storage/auth-session-repository.ts, lib/config.ts, wxt.config.ts] — the auth page, worker session path, and manifest to extend.
- [Source: Supabase docs via `mcp__supabase__search_docs` 2026-06-24] — `signInWithOAuth` `skipBrowserRedirect`/`data.url`; PKCE vs implicit (`flowType`); `chrome.identity.launchWebAuthFlow` + `getRedirectURL` redirect contract. **Re-verify exact shapes in Task 0.**

## Previous Story Intelligence (Story 3.1 + Epic 2 carry-forward)
- **Branch-per-story.** This story is on `story/3-2-google-oauth-sign-in` (off `mvp-code-qa`). Keep the story doc + sprint-status change + code on this branch; merge to `mvp-code-qa` only when code-review closes (that merge marks the story `done`). **Do not commit/push unless Lev explicitly asks.** (Epic-1 retro item; memory.)
- **MCP-first, verify external state.** Confirm the `signInWithOAuth`/`flowType` shapes and the `launchWebAuthFlow` redirect contract against the live docs **before** coding — do not assume from training data (memory; Epic 2 retro item 6). The flow-type default (PKCE) is exactly the kind of "looks right, fails end-to-end" trap MCP-first prevents.
- **Reuse the single enforcement boundary.** Token ownership stays in the worker; JWT verification stays in the one `requireAuth` middleware; the OAuth route stays a thin layer over the `IdentityProvider`. Do not scatter token reads into the auth page (parse-and-forward only) or add a second message path (memory: single enforcement boundary).
- **Inject collaborators for determinism.** The new route unit-tests against the mocked `IdentityProvider` (extend `makeProvider`); the pure `oauth-flow.ts` parser tests with a hand-built fragment/JWT — zero network, zero real Supabase (Story 3.1 pattern).
- **`shared/` build trap.** After editing `packages/shared/src/auth.ts`, run `pnpm --filter shared build` before downstream typecheck/test. Import is `zod/mini`.
- **Run the dev build, not just typecheck** (memory): an OAuth flow can compile clean and still fail (wrong flow type → no fragment tokens; missing `identity` permission → `launchWebAuthFlow` undefined; redirect not allowlisted → Supabase rejects). Task 9 on the real backend + a real Google account is the actual gate.
- **Plain-language considerations entries** (memory): keep the new `considerations.md` row in everyday Russian, no anglicisms, consistent with the surrounding T-rows.

## Latest tech notes
- **Supabase OAuth for a browser extension:** `signInWithOAuth({ provider:'google', options:{ skipBrowserRedirect:true, redirectTo } })` returns `data.url` (the Google→Supabase authorize URL) without navigating. Run it through `chrome.identity.launchWebAuthFlow({ url, interactive:true })`, which opens the consent window and resolves with the final redirect URL string. With the **implicit** flow the URL fragment carries `access_token`/`refresh_token`/`expires_at`/`expires_in`; with PKCE it carries `?code=` (needs `exchangeCodeForSession`, not viable here). We don't request Google's provider refresh token (no `access_type:'offline'`/`prompt:'consent'`) — only the Supabase session matters.
- **`browser.identity.getRedirectURL()`** returns the per-browser web-auth redirect base the extension must register in Supabase's allowlist and pass as `redirectTo`. Chrome: `https://<id>.chromiumapp.org/`. Firefox: `https://<uuid>.extensions.allizom.org/` (can vary per install — the OAuth-parity risk).
- **Deriving `AuthSession.user` from the fragment:** the fragment has no `user` object, but the `access_token` is a JWT whose payload holds `sub` (→ `user.id`) and `email` (→ `user.email`). Base64url-decode the payload segment on the auth page (no verification needed there — the worker/backend verify on use). This keeps the page free of any Supabase client while still producing the same `AuthSession` shape email sign-in returns.

## Dev Agent Record

### Agent Model Used

claude-sonnet-4-6

### Debug Log References

- Task 0 (MCP): Supabase implicit flow docs confirmed — tokens in URL fragment with `flowType: 'implicit'`. PKCE structurally impossible: backend stateless (`persistSession:false`), no code_verifier storage.
- Task 0 (MCP): `on_auth_user_created` trigger confirmed in DB via `execute_sql` — fires for any INSERT on `auth.users`, covers Google OAuth first-sign-in.
- Task 0 (Zod MCP): `z.string().check(z.url())` confirmed — same pattern as existing `z.string().check(z.email())` in auth.ts.
- Task 2 decision (a): single `flowType: 'implicit'` added to `createSupabaseClient`. One-liner; `flowType` only affects OAuth URL minting, not existing signUp/signIn/verifyOtp/signOut paths.
- Task 8: `translate.test.ts` stubIdentityProvider also required `getGoogleAuthorizeUrl` — added. Backend went 42→47; extension 143→150.
- Task 9 build: clean, auth.html emitted, `identity` in manifest.json confirmed.

### Completion Notes List

- Implemented implicit-flow Google OAuth on top of Story 3.1 auth infrastructure. No new background worker code needed — existing `auth/session-established` handler accepts any `AuthSession`.
- Decision (a) for flowType: added `flowType: 'implicit'` to the single shared `createSupabaseClient`. Safe: this option only changes OAuth URL minting; all email-auth paths unaffected.
- `parseOAuthCallback` in `oauth-flow.ts` extracts tokens from URL fragment and decodes JWT payload (base64url, no verification) to build `AuthSession.user` without a Supabase client on the auth page.
- DD §5.3 variance recorded: story pins `flowType: 'implicit'` explicitly (DD names `skipBrowserRedirect:true` but not the flow type); `getRedirectURL()` used at runtime (not hardcoded) so Firefox works.
- Manual gate (Task 9): Google provider + Supabase redirect allowlist (both Chrome `*.chromiumapp.org` and Firefox `*.extensions.allizom.org`) must be configured by Lev before end-to-end test can run.
- T-41 added to considerations.md (plain-language Russian, no anglicisms).

### File List

- packages/shared/src/auth.ts
- packages/backend/src/providers/supabase.ts
- packages/backend/src/providers/identity-provider.ts
- packages/backend/src/http/routes/auth.ts
- packages/backend/src/http/routes/auth.test.ts
- packages/backend/src/http/routes/translate.test.ts
- packages/extension/src/entrypoints/auth/oauth-flow.ts (NEW)
- packages/extension/src/entrypoints/auth/oauth-flow.test.ts (NEW)
- packages/extension/src/entrypoints/auth/App.vue
- packages/extension/wxt.config.ts
- docs/mvp/considerations.md
- _bmad-output/implementation-artifacts/3-2-google-oauth-sign-in.md
- _bmad-output/implementation-artifacts/sprint-status.yaml

### Change Log

- 2026-06-25: Story 3.2 implemented — Google OAuth sign-in via Supabase implicit flow. Backend route + IdentityProvider method + extension OAuth runner + 12 new tests (backend +5, extension +7). Build clean.
