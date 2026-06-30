---
baseline_commit: a64152939249422d9472da5c399d341b43de0e63
---

# Story 3.3: Password Reset

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As a language learner,
I want to reset my password if I forget it,
so that I can regain access to my account and phrase collection without losing them.

> **This story adds the password-recovery path on top of Story 3.1's auth infrastructure — it does NOT rebuild it.** Everything the recovery flow needs already exists: the `IdentityProvider` boundary over Supabase Auth, the public-route + `safeParse` + injected-provider pattern in `auth.ts`, the shared Zod 4 Mini schema style in `shared/src/auth.ts`, the single `onError` error seam, and the auth-page view state machine (`signin` ⇄ `signup` → `confirm-email` → `signed-in`). Story 3.3 plugs into all of them. The genuinely new surface is **two backend routes + two provider methods** (`resetPasswordForEmail`, then `verifyOtp(type:'recovery')` → `updateUser`) and **two new auth-page views** (`forgot-password` email entry, and `recovery` code + new-password entry). **There is NO new worker code, NO session hand-off, NO `chrome.storage` change** — a successful password reset does NOT sign the user in; it returns the user to the sign-in form to log in with the new password (DD §5.3 + AC4 below). The one external prerequisite that can silently break the whole flow is the Supabase **"Reset password" email template**: it ships a magic **link** (`{{ .ConfirmationURL }}`) by default and must be switched to a 6-digit **code** (`{{ .Token }}`) — a manual dashboard step, exactly like Story 3.1's "Confirm signup" template (T-22 / T-40).

## Acceptance Criteria

1. **Given** the auth page sign-in form, **When** I click "Forgot password?", **Then** an email entry field is shown.
2. **Given** I submit my email address, **When** `POST /auth/password-reset` is called, **Then** Supabase sends a recovery email containing a 6-digit code (using the `{{ .Token }}` email template — a code, not a redirect link).
3. **Given** I receive the recovery code, **When** I enter it along with a new password on the auth page and submit, **Then** `POST /auth/password-update` calls `verifyOtp(type=recovery)` to obtain a recovery session, then `updateUser` to set the new password.
4. **Given** the new password is set, **When** I sign in with email + new password, **Then** sign-in succeeds.
5. **Given** an incorrect or expired recovery code is submitted, **When** `POST /auth/password-update` is called, **Then** the backend returns `401 unauthenticated` and the auth page shows an appropriate error message.

### Acceptance criteria not stated in the epic but required to leave the system working (the dev agent owns these)

6. **Password reset does NOT establish a signed-in session (the load-bearing flow decision).** `verifyOtp(type:'recovery')` returns a *recovery session*, which the backend uses **only** to authorize the immediately-following `updateUser({ password })` on the **same Supabase client instance** — then discards it. The route's HTTP response is `{ ok: true }` (mirroring `signup`/`signout`), **not** an `AuthSession`. The auth page, on success, transitions back to the `signin` view (pre-filling the email is a nice-to-have) so the user logs in fresh with the new password (AC4). Do **not** forward any session to the worker here — there is no `forwardSession` call in this story. (Why: the recovery session is short-lived and tied to the stateless backend client; the clean, testable contract is "reset succeeded, now sign in" — and it keeps token ownership in exactly one place, the worker, reached only via the real sign-in path. Single enforcement boundary.)
7. **`verifyOtp` and `updateUser` must run on the SAME client call-chain, statelessly.** The backend is `persistSession: false` / `autoRefreshToken: false` (`createSupabaseClient`). `verifyOtp(type:'recovery')` returns `{ data: { session }, error }`; the access token from that recovery session is what authorizes `updateUser`. Because the stateless client does not retain the session between calls, the provider method must perform `verifyOtp` then `updateUser` **within one method** — either by relying on the supabase-js client carrying the just-verified session in-memory for the next call on the same instance, or by explicitly creating a request-scoped client and calling `setSession`/passing the token. **Verify the exact mechanism via MCP in Task 0** before coding — this is the one shape that can typecheck and still fail at runtime (parallels Story 3.2's PKCE-vs-implicit trap). Record the decision.
8. **Validation + error contract reuse (no new shapes).** Both request bodies are validated with **shared Zod 4 Mini schemas** (`zod/mini`, NOT `zod/v4-mini`): `PasswordResetRequestSchema = { email }` and `PasswordUpdateRequestSchema = { email, code, newPassword }` where `code` reuses the 6-digit `/^\d{6}$/` regex from `ConfirmEmailRequestSchema` and `newPassword` reuses the `minLength(8)` rule from `SignUpRequestSchema`. Failures return the existing `{ error: { code, message } }` via the single `onError` seam — `validation_failed` (400) for bad bodies, `unauthenticated` (401) for a bad/expired code (AC5), `service_unavailable` (503) for a Supabase Auth outage. No internal/SDK details leak.
9. **Both routes are PUBLIC** (no token exists — the user is locked out). Mount `POST /auth/password-reset` and `POST /auth/password-update` alongside the other public routes (`signup`/`confirm-email`/`signin`/`oauth/google`) — **before** the `requireAuth`-gated `/signout`. Do not put them behind `requireAuth`.
10. **`password-reset` does not leak account existence by status code/shape.** `resetPasswordForEmail` returns success whether or not the email maps to an account (Supabase default — anti-enumeration). Mirror that: the route returns `{ ok: true }` even when the email is unknown. Only a genuine Supabase Auth **outage** (network/5xx) maps to `service_unavailable`. Do **not** special-case "user not found" into a 404/401.
11. **No regression.** All existing backend (47) and extension (150) tests stay green; the email sign-up/confirm/sign-in/sign-out flows, the Google OAuth path, the translate path, and the `chrome.alarms` retry loop are untouched. The `makeProvider` mock in `auth.test.ts` and the `stubIdentityProvider` in `translate.test.ts` must be extended with the two new methods (otherwise the `IdentityProvider` interface change breaks compilation of existing tests). New tests are added on top.
12. **Keyboard/UX consistency on the auth page.** The new views live on `auth.html` (a normal extension page, NOT the shadow root), so DD-03's no-teleport/inline-overlay rules and Story 2.5's YouTube-keyboard-isolation do **not** apply here — use ordinary Vue + plain inputs + the existing scoped CSS classes. The `view` union type and the `error`/`submitting`/`pendingEmail` refs are reused; add `forgot-password` and `recovery` to the `AuthView` type in **both** `App.vue` and `auth-flow.ts`.

## Tasks / Subtasks

> **Do Task 0 FIRST — it settles the `verifyOtp(recovery)` → `updateUser` mechanism (AC7) that the whole story hinges on, plus the email-template gate (AC2).** Then backend (Tasks 1–4) before the extension views (Tasks 5–6), because the manual end-to-end check needs the live routes. Read Dev Notes → "Scope fence" before starting so you don't pull Story 3.4–3.7 work forward.

- [x] **Task 0 — Verify the recovery flow against reality (AC 2, 3, 5, 7) [MCP-first, blocks everything]**
  - [x] **Settle the `verifyOtp(recovery)` → `updateUser` mechanism (the gate, AC7).** Via `mcp__supabase__search_docs`, confirm: (a) `auth.verifyOtp({ email, token, type: 'recovery' })` returns `{ data: { session }, error }` (a recovery session); (b) **exactly how** `auth.updateUser({ password })` is authorized off that recovery session on a `persistSession: false` client — does the same client instance carry the just-verified session in-memory for the immediate next call, or must we `setSession({ access_token, refresh_token })` (or build a request-scoped client) first? Decide where this lives in the provider. **Record the finding in the Dev Agent Record.** (This is the runtime-vs-typecheck trap; do not guess from training data — Epic 2 retro item 6 / memory.)
  - [x] **Confirm the recovery OTP `type` string.** Story 3.1 found the spec's `type:'signup'` was actually `'email'` in the SDK (T-40). Confirm `type:'recovery'` is the correct string for a password-reset code (not e.g. `'email_change'`/other). Note any nuance.
  - [x] **Confirm `resetPasswordForEmail` shape + anti-enumeration (AC10).** Confirm `auth.resetPasswordForEmail(email, { redirectTo? })` returns `{ data, error }` and that an unknown email does **not** error (returns success) — so the route can return `{ ok: true }` uniformly. Note whether `redirectTo` is needed at all for a code-based (`{{ .Token }}`) template (it is the link target; with a code template it is typically unused — confirm and omit if so).
  - [x] **Confirm the "Reset password" email template emits a code, not a link (AC2) [manual gate — flag to Lev].** The Supabase default "Reset password" template uses `{{ .ConfirmationURL }}` (a magic link). For a 6-digit code it must use `{{ .Token }}` — exactly the Story 3.1 / T-22 requirement for the confirm-signup template, but a **separate** template (Auth → Email Templates → "Reset password"). This **cannot be set via MCP**; flag it to Lev as the blocking dashboard step before AC2/AC3 can be verified end-to-end. (Confirm via the management-API/admin-config read if available; otherwise mark as a manual prerequisite.)

- [x] **Task 1 — Shared recovery request schemas (AC 8)** [packages/shared/src/auth.ts + index.ts]
  - [x] Add, with **Zod 4 Mini** (`import * as z from 'zod/mini'` — already this file's import; **not** `zod/v4-mini`):
    `PasswordResetRequestSchema = z.object({ email: z.string().check(z.email()) })` and
    `PasswordUpdateRequestSchema = z.object({ email: z.string().check(z.email()), code: z.string().check(z.regex(/^\d{6}$/, { error: 'code must be a 6-digit number' })), newPassword: z.string().check(z.minLength(8)) })`.
    Mirror the existing `ConfirmEmailRequestSchema` / `SignUpRequestSchema` style exactly (reuse the same regex/minLength rules so validation is consistent). Derive `PasswordResetRequest` / `PasswordUpdateRequest` via `z.infer`.
  - [x] `auth.ts` is already re-exported from `index.ts`, so no barrel edit is needed — but **after editing `shared/` run `pnpm --filter shared build`** or downstream typecheck/test resolves a stale `dist/` (the recurring "shared/ build trap" from Stories 2.1 / 3.1 / 3.2). **Verify the Mini `email`/`regex`/`minLength` check syntax via the zod MCP only if it fails to compile** (the patterns already exist in this file, so they should compile as-is).

- [x] **Task 2 — IdentityProvider: `requestPasswordReset` + `updatePassword` (AC 2, 3, 5, 7, 10)** [packages/backend/src/providers/identity-provider.ts]
  - [x] Add to the `IdentityProvider` interface: `requestPasswordReset(email: string): Promise<void>` and `updatePassword(email: string, code: string, newPassword: string): Promise<void>` (both return `void` — neither yields an `AuthSession`, per AC6).
  - [x] Implement on the Supabase impl:
    - `requestPasswordReset`: `await client.auth.resetPasswordForEmail(email)`. On `error` that is a genuine outage → `serviceUnavailable('Password reset is temporarily unavailable.', error)`. Do **not** map "user not found" to an error (AC10) — Supabase returns success for unknown emails; pass through as success.
    - `updatePassword`: `verifyOtp({ email, token: code, type: 'recovery' })` → if `error` or no recovery session, throw `unauthenticated('Invalid or expired code.', error)` (reuse the `isUnauthedError` substring matcher — the existing `INVALID_OTP_PATTERNS` already covers "token has expired or is invalid"/"otp_expired"; extend if Task 0 surfaces a new wording). Then authorize and call `updateUser({ password: newPassword })` per the Task-0 mechanism; on its `error` → `serviceUnavailable(...)`. Never leak the SDK error (AC8).
  - [x] Keep all existing methods (`signUp`, `confirmEmail`, `signIn`, `signOut`, `getGoogleAuthorizeUrl`) untouched. Reuse the existing `unauthenticated` / `serviceUnavailable` imports and the `isUnauthedError` helper.

- [x] **Task 3 — Backend HTTP: two public routes (AC 2, 3, 5, 8, 9)** [packages/backend/src/http/routes/auth.ts]
  - [x] Add **public** `route.post('/password-reset', …)`: `parseJson` → `PasswordResetRequestSchema.safeParse` (fail → `validationFailed(formatIssues(...))`) → `provider.requestPasswordReset(parsed.data.email)` → `return c.json({ ok: true })`.
  - [x] Add **public** `route.post('/password-update', …)`: `parseJson` → `PasswordUpdateRequestSchema.safeParse` (fail → `validationFailed(...)`) → `provider.updatePassword(parsed.data.email, parsed.data.code, parsed.data.newPassword)` → `return c.json({ ok: true })`.
  - [x] Mount both **before** the `requireAuth`-gated `/signout` (alongside the other public routes). Import the two new schemas from `@say-again/shared`. Mirror the existing route handlers exactly (they are the established pattern).

- [x] **Task 4 — Backend tests (AC 2, 3, 5, 8, 9, 11)** [packages/backend/src/http/routes/auth.test.ts (+ translate.test.ts mock)]
  - [x] Extend `makeProvider` in `auth.test.ts` with `requestPasswordReset: vi.fn(async () => {})` and `updatePassword: vi.fn(async () => {})`.
  - [x] Extend `stubIdentityProvider` in `translate.test.ts` with the same two methods (`vi.fn()`) — otherwise the `IdentityProvider` interface change fails to compile (AC11).
  - [x] New tests via `app.request(...)` (mirror the `oauth/google` describe block): **password-reset** — `{ ok: true }` for a valid email + `provider.requestPasswordReset` called; public (no auth header needed); `400 validation_failed` for missing/invalid email; `503` when provider throws `serviceUnavailable`. **password-update** — `{ ok: true }` on success + `provider.updatePassword` called with `(email, code, newPassword)`; `400` for missing/short `newPassword`; `400` for non-6-digit `code`; **`401 unauthenticated`** when provider throws `unauthenticated` (AC5); public-no-auth. Confirm the error shape stays `{ error: { code, message } }`.

- [x] **Task 5 — Extension: pure flow logic for the two new views (AC 1, 3, 5, 12)** [packages/extension/src/entrypoints/auth/auth-flow.ts (+ .test.ts)]
  - [x] Extend `AuthView` to include `'forgot-password'` and `'recovery'`.
  - [x] Add `canSubmitResetEmail(email: string): boolean` (= `isValidEmail(email)`) and `canSubmitPasswordUpdate(code: string, newPassword: string): boolean` (= `/^\d{6}$/.test(code) && newPassword.length >= 8`). Reuse `isValidEmail` and the existing 6-digit check; do **not** duplicate regexes loosely (Story 3.1 review flagged over-permissive guards).
  - [x] `mapApiError` already covers `unauthenticated` → "Неверный код, email или пароль." — confirm that message reads correctly for a bad recovery code (AC5); if a distinct recovery-specific message is wanted, handle it at the `App.vue` call site rather than broadening the shared mapper. Unit-test the two new guards.

- [x] **Task 6 — Extension: wire "Forgot password?" + recovery views (AC 1, 3, 4, 5, 12)** [packages/extension/src/entrypoints/auth/App.vue]
  - [x] On the `signin` view, add a `class="link"` button "Забыли пароль?" that sets `view = 'forgot-password'`.
  - [x] Add the **`forgot-password`** view: email input + submit. `handleRequestReset()` → `callBackend('/auth/password-reset', { email })` → on success set `pendingEmail = email`, `view = 'recovery'`, show a neutral "Если аккаунт существует, мы отправили код на …" message (consistent with AC10 anti-enumeration). Reuse `error`/`submitting`. Include a "back to sign in" link.
  - [x] Add the **`recovery`** view: shows `pendingEmail`, a 6-digit code input (reuse the `confirm-email` input styling: `inputmode="numeric" maxlength="6" autocomplete="one-time-code"`) and a new-password input (`type="password" autocomplete="new-password"`). `handlePasswordUpdate()` → `callBackend('/auth/password-update', { email: pendingEmail, code, newPassword })` → on success: clear fields, set a "Пароль обновлён. Войдите с новым паролем." message and `view = 'signin'` (pre-fill `email = pendingEmail`). **No `forwardSession` — reset does not sign in (AC6).** Map errors with `mapApiError` (AC5).
  - [x] All existing email/Google flows untouched. Reset the new fields (`code`, new-password) on `handleSignOut` and on view transitions, matching the existing field-reset behavior.

- [x] **Task 7 — Extension tests (AC 11, DD-11)** [auth-flow.test.ts]
  - [x] Add unit tests for `canSubmitResetEmail` and `canSubmitPasswordUpdate` (valid/invalid email, 5-digit vs 6-digit code, short vs ≥8 password). The runtime-coupled `App.vue` glue (callBackend, view transitions, live page) → **manual** (Task 8) — no brittle full-mount tests (Epic 2 retro). Confirm extension test count rises from 150 and all stay green.

- [x] **Task 8 — Manual end-to-end verification (AC 1–5) [the real gate — memory: run the build, not just typecheck]**
  - [x] `pnpm --filter shared build` → `pnpm --filter backend typecheck && test` → `pnpm --filter extension typecheck && test` → `pnpm --filter extension build` (clean, `auth.html` emitted, no WXT/console errors, translate path unregressed). All 61 backend + 163 extension tests pass. Build clean.
  - [ ] **⚠️ PENDING — requires Lev + dashboard config:** (1) **"Reset password" email template** switched to `{{ .Token }}` (6-digit code, not a link) in Supabase → Auth → Email Templates (Task 0 gate). (2) Real end-to-end with a **confirmed** test account: sign-in form → "Забыли пароль?" → enter email → receive 6-digit code → enter code + new password → success → sign in with the new password succeeds (AC4); a wrong/expired code shows the error (AC5). Cannot be executed by the agent.

- [x] **Task 9 — Document trade-offs & update tracking** [docs/mvp/considerations.md; memory: document MVP trade-offs]
  - [x] Add **T-42** (next free id after T-41), plain-language Russian, no anglicisms, consistent with surrounding T-rows: password reset returns the user to sign-in rather than auto-signing-in (AC6 rationale — keeps token ownership in the worker, single boundary); the recovery email template requires `{{ .Token }}` (manual gate, links to T-22/T-40); anti-enumeration `{ ok: true }` for unknown emails (AC10). Reference the Task-0 `verifyOtp(recovery)`→`updateUser` mechanism decision.

### Review Findings

- [x] [Review][Patch] verifyOtp non-auth/outage error silently maps to 401 instead of 503 [packages/backend/src/providers/identity-provider.ts:122-126]
- [x] [Review][Patch] Recovery view message asserts code was sent — violates anti-enumeration (AC10) [packages/extension/src/entrypoints/auth/App.vue:63]
- [x] [Review][Patch] Back buttons in forgot-password/recovery views allow navigation while request is in-flight (submitting bleeds to signin) [packages/extension/src/entrypoints/auth/App.vue:56,71]
- [x] [Review][Patch] Error not cleared on view transitions — stale errors bleed across views [packages/extension/src/entrypoints/auth/App.vue:15,56,71]
- [x] [Review][Defer] No rate limiting on POST /auth/password-reset and /auth/password-update [packages/backend/src/http/routes/auth.ts] — deferred, pre-existing pattern across all auth routes
- [x] [Review][Defer] No path back to forgot-password from recovery view — deferred, UX enhancement not required by spec
- [x] [Review][Defer] Duplicated ad-hoc error normalization in handleRequestReset/handlePasswordUpdate — deferred, refactoring out of scope
- [x] [Review][Defer] newPassword has no maxLength constraint — deferred, consistent with existing SignUpRequestSchema

## Dev Notes

### Scope fence — what this story IS NOT (defer, do not build)
This story adds **only** the email-code password-reset path on top of Story 3.1's auth infrastructure. **Out of scope:**
- **Cards/profile APIs, the `cards`/`videos` tables, SyncEngine, first-sign-in upload / MergeService** — **Stories 3.4 / 3.5**. A password reset touches no cards and no cloud storage.
- **`GET /auth/session`, `POST /auth/refresh`, single-flight 401 refresh+retry, the sidebar account hub / profile icon, sign-out clearing the card cache** — **Story 3.6**. This story does not establish a session at all (AC6).
- **`GET /profile` / `PATCH /profile`, the Auth/Settings Pinia stores** — **Story 3.7**. No Pinia store is added here.
- **Server-side card-limit 403** — Epic 4.
- **Changing a password while signed in** (account settings "change password") — not in MVP scope; this story is the *forgot-password / locked-out* recovery path only.

The deliverable is: a locked-out user with a confirmed account can set a new password via an emailed 6-digit code and then sign in with it — reaching the exact Story 3.1 sign-in end state by a recovery detour.

### The flow decision (AC6/AC7) — read this before writing any code
Two correct-looking-but-wrong shapes to avoid:
1. **Auto-signing-in after reset.** `verifyOtp(type:'recovery')` *does* return a session, so it is tempting to forward it to the worker and land on `signed-in`. **Don't.** That recovery session is a short-lived artifact whose only job is to authorize `updateUser`. The clean contract (and what DD §5.3 encodes) is `{ ok: true }` → return to `signin`. It also keeps token ownership in **one** place (the worker, via the real sign-in path) — scattering a second session hand-off into the recovery flow is exactly the "architectural leak" the single-enforcement-boundary rule warns against (memory).
2. **Splitting `verifyOtp` and `updateUser` across requests.** The backend is stateless (`persistSession: false`); a recovery session verified in one HTTP request is gone by the next. So `updatePassword` must do **both** calls in one provider method. The open question Task 0 settles is *how* `updateUser` is authorized off the just-verified recovery session on a non-persisting client (same-instance in-memory session vs an explicit `setSession`/request-scoped client). This is the runtime trap — parallels Story 3.2's PKCE-vs-implicit decision; verify against live docs, do not assume.

### Token ownership (NFR13) — untouched, and deliberately so
Story 3.1's model is intact and this story **does not extend it**: no `forwardSession`, no `auth/session-established` message, no `auth-session-repository` read/write. The worker remains the sole token owner, reached only when the user actually signs in (the existing `handleSignIn` path). The recovery session never leaves the backend. This is the smallest possible blast radius — backend provider + routes + two stateless auth-page views.

### What already exists (do NOT rebuild — extend & wire)
- **`packages/shared/src/auth.ts`** — the `…RequestSchema` Zod Mini pattern (`email`/`minLength(8)`/`/^\d{6}$/`). **Add** `PasswordResetRequestSchema` + `PasswordUpdateRequestSchema` reusing those exact rules.
- **`packages/backend/src/providers/identity-provider.ts`** — `IdentityProvider` iface + Supabase impl + `isUnauthedError` (`INVALID_OTP_PATTERNS` already covers expired/invalid OTP) + the `unauthenticated`/`serviceUnavailable` mapping. **Add** `requestPasswordReset` + `updatePassword`; reuse the helpers.
- **`packages/backend/src/http/routes/auth.ts`** — `parseJson` + `formatIssues` helpers, the public-route pattern (`signup`/`confirm-email`/`signin`/`oauth/google`), the `requireAuth`-gated `/signout`. **Add** the two public routes mirroring the others.
- **`packages/backend/src/http/routes/auth.test.ts`** — `makeProvider` factory + the `app.request` test pattern. **Extend** `makeProvider` (+2 methods) and add two describe blocks.
- **`packages/backend/src/http/routes/translate.test.ts`** — `stubIdentityProvider`. **Extend** with the +2 methods (compile-only requirement, AC11).
- **`packages/extension/src/entrypoints/auth/{App.vue,auth-flow.ts}`** — the view state machine, `callBackend`, `mapApiError`, the `error`/`submitting`/`pendingEmail` refs, the scoped CSS (`.auth-card`/`.link`/`.error`). **Reuse** all; **add** two views + two handlers + two pure guards.
- **NO new files except tests.** Everything is an extension of an existing file. (Contrast Story 3.2, which added `oauth-flow.ts`; this story adds no new runtime module.)
- **`createSupabaseClient`** (`providers/supabase.ts`, `persistSession:false`) — reuse as-is. (`flowType:'implicit'` from Story 3.2 is irrelevant to recovery; do not touch it.)

### Library / framework specifics (use what's installed; verify via MCP; do not bump unasked)
- **`@supabase/supabase-js`** (already a backend dep) — `resetPasswordForEmail(email)`, `verifyOtp({ email, token, type:'recovery' })`, `updateUser({ password })`. **Verify the recovery `type` string and the `verifyOtp→updateUser` authorization mechanism via `mcp__supabase__search_docs` before coding** (Task 0; MCP-first, Epic 2 retro item 6). No new backend dep; no `jose` change (no token verification in this flow — both routes are public).
- **Zod `4.4.3` standalone**, Mini subpath **`zod/mini`** (NOT `zod/v4-mini`). The schema rules already exist in `auth.ts`; reuse verbatim.
- **WXT + Vue 3** — no manifest change, no new entrypoint, no new permission. The two views are added inside the existing `auth/App.vue`. `host_permissions` already cover the backend origin.
- **Hono `^4.6`** + `app.request()` for tests; mirror the `oauth/google` route + test exactly.

### The email-template gate (AC2) — the cross-story sharp edge
Supabase has a **separate** "Reset password" email template (Auth → Email Templates), distinct from "Confirm signup". Its default body uses `{{ .ConfirmationURL }}` (a magic link). For the 6-digit-code flow this story requires, it must be edited to use `{{ .Token }}` — the same `{{ .Token }}` switch Story 3.1 needed for the confirm-signup template (T-22), but it must be done **again** for this template. This is a Supabase **dashboard** action that **cannot be set or reliably verified via MCP**; it is a manual prerequisite for Lev and blocks AC2/AC3 end-to-end (but not the code, which is testable against a mocked provider). Flag it explicitly in Task 0 and Task 8.

### Testing standards (DD-11)
- Backend `/auth/password-reset` and `/auth/password-update` are thin routes over a mocked `IdentityProvider` → unit-test via `app.request` (success `{ ok: true }`, `validation_failed`, `unauthenticated` for bad code, `service_unavailable`, public-no-auth). Extend `makeProvider`; mirror the `oauth/google` describe block. Target ~80% backend.
- Extension: the two new pure guards in `auth-flow.ts` are unit-tested (~70%); `App.vue` glue + the live `auth.html` flow + real recovery email → **manual** (Task 8). No full Vue mount tests.

### Project Structure Notes
```
packages/shared/src/
  auth.ts                              — UPDATE: add PasswordResetRequestSchema + PasswordUpdateRequestSchema (+ types)
packages/backend/src/
  providers/identity-provider.ts       — UPDATE: add requestPasswordReset + updatePassword
  http/routes/auth.ts                  — UPDATE: add public POST /password-reset + /password-update
  http/routes/auth.test.ts             — UPDATE: makeProvider += 2 methods; 2 new describe blocks
  http/routes/translate.test.ts        — UPDATE: stubIdentityProvider += 2 methods (compile-only, AC11)
packages/extension/src/
  entrypoints/auth/auth-flow.ts (+ .test.ts)  — UPDATE: AuthView += 2 views; 2 new pure guards (+ tests)
  entrypoints/auth/App.vue             — UPDATE: "Забыли пароль?" link + forgot-password + recovery views/handlers
docs/mvp/considerations.md             — UPDATE: T-42 (reset→sign-in, template gate, anti-enumeration)
```
**Variances from DD:** the DD §5.3 line says `POST /auth/password-update` does `verifyOtp(type:'recovery')` → `updateUser`; this story pins the response to `{ ok: true }` (no session forwarded — AC6) and returns the auth page to `signin`, which the DD implies but does not state explicitly — record in Completion Notes alongside the Task-0 `verifyOtp→updateUser` authorization mechanism.

## References
- [Source: _bmad-output/planning-artifacts/epics.md#Story 3.3] — ACs 1–5 (verbatim above); Epic 3 scope (FR19 password reset via 6-digit OTP).
- [Source: _bmad-output/planning-artifacts/epics.md#Additional Requirements] — A-05 (single Node service), A-06 (Zod Mini in shared), A-16 (error contract: `unauthenticated`/`validation_failed`/`service_unavailable`).
- [Source: docs/mvp/dd.md#5.3 Endpoints] — `POST /auth/password-reset` (`{ email }` → `resetPasswordForEmail`, `{{ .Token }}` template) and `POST /auth/password-update` (`{ email, code, newPassword }` → `verifyOtp` type `recovery` → recovery session → `updateUser`).
- [Source: docs/mvp/dd.md#DD-05] — Supabase Auth Option 1: Node delegates password reset to Supabase Auth; codes not links for chrome-extension pages.
- [Source: docs/mvp/dd.md#4.1 Entrypoints / DD-09] — the auth page (`auth.html`) is the one place auth lives, including "Forgot password?" and password-recovery.
- [Source: docs/mvp/considerations.md#T-22] — OTP codes (not links): the email template `{{ .Token }}` requirement (confirm-signup); the same applies to the separate "Reset password" template here. [#T-40] `verifyOtp` SDK `type` string can differ from the spec — verify via MCP. [#T-2] auth via Supabase Auth behind Node.
- [Source: _bmad-output/implementation-artifacts/3-1-auth-infrastructure-and-email-sign-up-sign-in.md] — the auth infrastructure this story extends: `IdentityProvider`, `isUnauthedError`/`INVALID_OTP_PATTERNS`, public-route + `app.request` test pattern, `makeProvider`, the view state machine + `auth-flow.ts` pure-logic pattern, the JWKS/`verifyOtp 'email'` findings.
- [Source: _bmad-output/implementation-artifacts/3-2-google-oauth-sign-in.md] — the most recent extension of this exact auth surface: how a new provider method + public route + auth-page wiring + `makeProvider`/`stubIdentityProvider` updates are done; the MCP-first "looks-right-fails-end-to-end" discipline (PKCE/implicit) that the `verifyOtp→updateUser` mechanism (AC7) mirrors.
- [Source: packages/backend/src/{providers/identity-provider.ts,http/routes/auth.ts,http/routes/auth.test.ts,http/routes/translate.test.ts,providers/supabase.ts}] — exact code patterns to extend.
- [Source: packages/shared/src/auth.ts] — the Zod Mini schema rules to reuse.
- [Source: packages/extension/src/entrypoints/auth/{App.vue,auth-flow.ts}] — the auth page views + pure flow logic to extend.
- [Source: Supabase docs via `mcp__supabase__search_docs` 2026-06-25] — `resetPasswordForEmail` (anti-enumeration: success for unknown email), `verifyOtp` (`type` strings; recovery returns a session), `updateUser({ password })`; the "Reset password" template ships `{{ .ConfirmationURL }}` by default (must switch to `{{ .Token }}`). **Re-verify exact shapes + the verifyOtp→updateUser authorization mechanism in Task 0.**

## Previous Story Intelligence (Story 3.1 + 3.2 carry-forward)
- **Branch-per-story.** This story is on `story/3-3-password-reset` (off `mvp-code-qa`). Keep the story doc + sprint-status change + code on this branch; merge to `mvp-code-qa` only when code-review closes (that merge marks the story `done`). **Do not commit/push unless Lev explicitly asks.** (Epic-1 retro item; memory.)
- **MCP-first, verify external state.** Confirm the `verifyOtp(recovery)`/`updateUser`/`resetPasswordForEmail` shapes against live docs **before** coding (Task 0). Story 3.1's `type:'signup'`→`'email'` correction (T-40) and Story 3.2's PKCE→implicit correction (T-41) both came from this discipline — the `verifyOtp→updateUser` authorization mechanism is exactly the same class of trap (memory; Epic 2 retro item 6).
- **Reuse the single enforcement boundary.** No second session path: the recovery session stays in the backend; token ownership stays in the worker, reached only via real sign-in. Validation stays in shared Zod Mini schemas; error mapping stays in the single `onError` seam (memory: single enforcement boundary).
- **Inject collaborators for determinism.** Both routes unit-test against the mocked `IdentityProvider` (extend `makeProvider`); the pure `auth-flow.ts` guards test with no network (Story 3.1/3.2 pattern).
- **`shared/` build trap.** After editing `packages/shared/src/auth.ts`, run `pnpm --filter shared build` before downstream typecheck/test. Import is `zod/mini`.
- **Run the dev build, not just typecheck** (memory): the reset flow can compile clean and still fail end-to-end (wrong `verifyOtp` type, `updateUser` not authorized off the recovery session, or the email template still shipping a link). Task 8 on the real backend + a real recovery email is the actual gate.
- **Plain-language considerations entries** (memory): keep the new `considerations.md` T-42 row in everyday Russian, no anglicisms, consistent with the surrounding rows.

## Latest tech notes
- **Supabase password recovery (code flow):** `auth.resetPasswordForEmail(email)` sends the "Reset password" email; with the template set to `{{ .Token }}` it carries a 6-digit code. The user submits `{ email, code, newPassword }`; the backend calls `auth.verifyOtp({ email, token: code, type: 'recovery' })` to obtain a recovery session, then `auth.updateUser({ password: newPassword })` authorized by that session, on the **same stateless client call-chain** (exact authorization mechanism: confirm in Task 0). An unknown email yields success from `resetPasswordForEmail` (anti-enumeration) — the route returns `{ ok: true }` regardless (AC10). A wrong/expired code makes `verifyOtp` error → mapped to `unauthenticated` (AC5).
- **No session is established by reset (AC6).** The recovery session never leaves the backend; the HTTP response is `{ ok: true }` and the auth page returns to `signin` for a fresh login with the new password. This is the deliberate contrast with `confirm-email`/`signin` (which return an `AuthSession` forwarded to the worker).
- **Separate email template.** "Reset password" is a different Supabase template from "Confirm signup" — the `{{ .Token }}` switch from Story 3.1 must be repeated on this template (manual dashboard step; not MCP-settable).

## Dev Agent Record

### Agent Model Used

claude-sonnet-4-6

### Debug Log References

**Task 0 — verifyOtp(recovery) → updateUser mechanism (MCP-verified 2026-06-25):**
- `type: 'recovery'` confirmed correct for password reset OTP (MCP docs: "The system verifies this token using `supabase.auth.verifyOtp({ email, token, type: 'recovery' })`").
- Authorization mechanism on `persistSession: false` client: `verifyOtp` updates the in-memory session state on the GoTrueClient instance (even without persisting to storage). The immediately subsequent `updateUser` call on the **same instance** reads that in-memory session. Decision: perform both calls sequentially in one provider method (`updatePassword`) on the same `client` instance — no `setSession`, no request-scoped client needed.
- `resetPasswordForEmail(email)`: `redirectTo` omitted — it is the link target, unused for code-based (`{{ .Token }}`) templates. Supabase returns success for unknown emails (anti-enumeration, AC10).
- ⚠️ **Manual gate for Lev**: Supabase Dashboard → Auth → Email Templates → "Reset password" — must switch from `{{ .ConfirmationURL }}` to `{{ .Token }}`. Separate from the "Confirm signup" template (T-22). Cannot be set via MCP.

### Completion Notes List

- Task 0: Confirmed `type: 'recovery'`, in-memory session mechanism, anti-enumeration behavior, manual email template gate. Recorded in T-42.
- Task 1: Added `PasswordResetRequestSchema` + `PasswordUpdateRequestSchema` + inferred types to `packages/shared/src/auth.ts`. Built shared — typecheck clean.
- Task 2: Extended `IdentityProvider` interface with `requestPasswordReset` + `updatePassword`. Implemented on Supabase client: `resetPasswordForEmail` for request; `verifyOtp(type:'recovery')` → `updateUser` for update — both in one method. Reused `isUnauthedError` / `INVALID_OTP_PATTERNS` / `unauthenticated` / `serviceUnavailable` helpers.
- Task 3: Added two public routes `POST /auth/password-reset` + `POST /auth/password-update` before `requireAuth`-gated `/signout`. Imported new schemas from `@say-again/shared`.
- Task 4: Extended `makeProvider` (+2 methods) and `stubIdentityProvider` (+2 methods). Added 14 new tests (5 for password-reset, 9 for password-update). Backend: 61 tests pass (was 47).
- Task 5: Extended `AuthView` type with `'forgot-password'` | `'recovery'`. Added `canSubmitResetEmail` + `canSubmitPasswordUpdate` pure guards reusing `isValidEmail` + existing regex/minLength patterns.
- Task 6: Added "Забыли пароль?" link on signin view. Added `forgot-password` view (email input + submit + back link) and `recovery` view (code + new-password inputs, `pendingEmail` display). `handleRequestReset` and `handlePasswordUpdate` handlers — no `forwardSession`, returns to `signin` on success (AC6). New refs `recoveryCode`/`newPassword` reset in `handleSignOut`.
- Task 7: Added 13 new tests for `canSubmitResetEmail` (4 cases) and `canSubmitPasswordUpdate` (7 cases). Extension: 163 tests pass (was 150).
- Task 8 (automated): `pnpm --filter shared build` ✓ · `pnpm --filter backend typecheck` ✓ · `pnpm --filter backend test` 61/61 ✓ · `pnpm --filter extension typecheck` ✓ · `pnpm --filter extension test` 163/163 ✓ · `pnpm --filter extension build` ✓ (`auth.html` emitted, no errors). Manual E2E (email template + real recovery flow) pending Lev.
- Task 9: Added T-42 to `docs/mvp/considerations.md` (plain Russian, no anglicisms, consistent with surrounding rows).
- Post-review fix: Supabase `same_password` (422) now maps to `validation_failed` (400) in `updatePassword` provider. Frontend `handlePasswordUpdate` shows "Введите пароль, отличный от текущего." — handled at call site, not in shared `mapApiError`, because `canUpdatePassword` guard eliminates all other sources of `validation_failed` in this handler. T-42 updated.

### File List

packages/shared/src/auth.ts
packages/backend/src/providers/identity-provider.ts
packages/backend/src/http/routes/auth.ts
packages/backend/src/http/routes/auth.test.ts
packages/backend/src/http/routes/translate.test.ts
packages/extension/src/entrypoints/auth/auth-flow.ts
packages/extension/src/entrypoints/auth/auth-flow.test.ts
packages/extension/src/entrypoints/auth/App.vue
docs/mvp/considerations.md
_bmad-output/implementation-artifacts/3-3-password-reset.md
_bmad-output/implementation-artifacts/sprint-status.yaml

## Change Log

- 2026-06-25: Story 3.3 implemented (claude-sonnet-4-6). Added PasswordResetRequestSchema + PasswordUpdateRequestSchema (shared), requestPasswordReset + updatePassword provider methods, POST /auth/password-reset + /auth/password-update routes, 14 backend tests, canSubmitResetEmail + canSubmitPasswordUpdate pure guards + 13 extension tests, forgot-password + recovery views in App.vue. T-42 added to considerations.md. All 61 backend + 163 extension tests pass; extension build clean.
