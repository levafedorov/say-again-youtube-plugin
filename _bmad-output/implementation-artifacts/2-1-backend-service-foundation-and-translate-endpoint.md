---
baseline_commit: 7f3e132c2876d9e5b74905c178c227a06bc8b976
---

# Story 2.1: Backend Service Foundation & `/translate` Endpoint

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As a language learner,
I want a translation of my selected phrase to be available from the extension,
so that I can understand the phrase's meaning without leaving the video.

> This is the **first real backend story**. Epic 1 shipped only a Hono skeleton (`packages/backend/src/index.ts` — one `serve()` call, no routes). Story 2.1 stands up the backend's real architecture (HTTP → service → provider layering, DD §5.1) behind a single endpoint, `POST /translate`, and makes the `shared/` package a true cross-package contract. Stories 2.2–2.4 (extension-side translation UI, retry, language settings) consume this endpoint and the shared exports created here.

## Acceptance Criteria

1. **Given** all required environment variables are set (`SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `GOOGLE_APPLICATION_CREDENTIALS`, `GCP_PROJECT_ID`), **When** the backend starts, **Then** the Hono service starts successfully and `POST /translate` is reachable.
2. **Given** a required environment variable is missing, **When** the backend starts, **Then** the process exits immediately with a clear error message naming the missing variable.
3. **Given** a valid request body `{ text, targetLang }` where `targetLang` is in the shared supported-language list and no cache entry exists, **When** `POST /translate` is called, **Then** the backend calls Google Cloud Translation v2, stores the result in the `translations` Postgres table keyed by `(target_lang, sha256(text))`, and returns `{ translation }` within 2 seconds.
4. **Given** a valid request with a `(text, targetLang)` pair already present in the `translations` cache, **When** `POST /translate` is called, **Then** the cached result is returned without calling Google's API, within 500 ms.
5. **Given** `text` exceeds the Zod-capped maximum length, or `targetLang` is not in the shared supported-language list, **When** `POST /translate` is called, **Then** the backend returns `{ error: { code: "validation_failed", message: "..." } }` with HTTP 400.
6. **Given** the Google Cloud Translation API is unavailable (timeout, 5xx, or rate limit), **When** `POST /translate` is called, **Then** the backend returns `{ error: { code: "translation_unavailable", message: "..." } }` with HTTP 503; the result is not cached and the backend does not retry the vendor itself.
7. **Given** any request body fails Zod validation, **Then** the response always uses the shared error shape `{ error: { code, message } }` — no internal error details are leaked to the client.
8. **Given** the `shared/` package is imported by both the extension and the backend, **When** TypeScript compilation runs for both packages, **Then** both compile without errors; the supported-language list and error code set are defined once in `shared/` and reused by both sides.

## Tasks / Subtasks

> **Do Task 1 and Task 2 FIRST.** They are the two carry-forward debt items the Epic 1 retro explicitly scheduled into this story (retro action items 3 & 4). Everything else depends on `shared/` exporting runtime values and the backend bootstrapping cleanly.

- [x] **Task 1 — Make `shared/` a real cross-package contract (AC: 8)** [retro item 3; deferred-work.md]
  - [x] Add a `build` script (`"build": "tsc"`) to `packages/shared/package.json`; the existing `tsconfig.json` already emits to `dist/` (`outDir: ./dist`, `rootDir: ./src`). Also added `"declaration": true` to the tsconfig so the build emits `index.d.ts` (the `types` target).
  - [x] Change `packages/shared/package.json` so consumers resolve compiled JS, not raw `.ts`: set `"type": "module"`, `"main": "./dist/index.js"`, `"types": "./dist/index.d.ts"`, and `"exports": { ".": { "types": "./dist/index.d.ts", "import": "./dist/index.js" } }`. (Today it points `main`/`exports` at `./src/index.ts` — that breaks Node ESM the moment the backend imports a *runtime* value from shared, which this story does. See Dev Notes → "shared/ build trap".)
  - [x] **Replace the placeholder error type** in `packages/shared/src/` with the real DD §5.4 / epics A-16 code set. The current `ErrorCode` union (`UNAUTHORIZED | FORBIDDEN | NOT_FOUND | VALIDATION_ERROR | INTERNAL_ERROR | RATE_LIMITED`) is wrong and unused by any consumer (verified) — replace it, do not extend it. New set: `unauthenticated | validation_failed | limit_reached | not_found | translation_unavailable | service_unavailable | internal`. Keep the `ApiError` shape `{ error: { code: ErrorCode; message: string } }`.
  - [x] Define the **supported-language list once** in shared (`SUPPORTED_LANGUAGES` — `{ code, label }[]` plus a derived `SupportedLanguageCode` type and a `SUPPORTED_LANGUAGE_CODES` readonly tuple). Codes are Google Cloud Translation v2 target-language codes (ISO-639-1, e.g. `ru`, `en`, `es`). This is the single source consumed by the backend (validate `targetLang`) and, in Story 2.4, the extension picker. (DD §4.4, considerations T-16.)
  - [x] Define the **`POST /translate` request/response contract** in shared with **Zod 4 Mini** (`import * as z from 'zod/v4-mini'` — already available in installed `zod@3.25.76`, no dependency change): `TranslateRequestSchema = z.object({ text: <non-empty, max-length-capped string>, targetLang: z.enum(SUPPORTED_LANGUAGE_CODES) })`, derived type `TranslateRequest`, and a `TranslateResponse = { translation: string }` type. Cap `text` length (recommend 1000 chars — see Dev Notes). (DD-12, A-06.)
  - [x] Re-export everything from `packages/shared/src/index.ts` (barrel). Suggested files: `errors.ts`, `languages.ts`, `translate.ts`. Relative barrel imports use explicit `.js` extensions so the emitted `dist/` is runnable under Node ESM (verified `node dist/index.js` runs clean).
  - [x] Run `pnpm --filter shared build` and confirm `packages/shared/dist/index.js` + `index.d.ts` exist.

- [x] **Task 2 — Backend bootstrap hardening (AC: 1, 2)** [retro item 4; deferred-work.md]
  - [x] Add `config/env.ts`: read and **validate required env vars on startup**, exit fast (`process.exit(1)` with a message naming the missing variable) if any of `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `GOOGLE_APPLICATION_CREDENTIALS`, `GCP_PROJECT_ID` is absent. Make this a pure, testable function (e.g. `loadEnv(source = process.env)` that throws a typed error) so AC2 can be unit-tested without spawning a process; `index.ts` calls it and translates the throw into `exit(1)`. Implemented as `loadEnv(source = process.env)` throwing `EnvValidationError` (carries `missing[]`); only the four vars this story needs are required (auth/Stripe/JWT vars arrive in Epics 3–4). Verified end-to-end: `node dist/index.js` with no env → exit 1 naming all missing vars.
  - [x] Make the port env-configurable: `PORT` (default 3000), and add `serve(...).on('error', …)` so an `EADDRINUSE` logs a clear message and exits instead of an uncaught throw. (`packages/backend/src/index.ts` currently hardcodes `port: 3000` and has no error handler.) Also added `"type": "module"` to `packages/backend/package.json` and `.js` import extensions so the compiled `dist/` is Node-ESM-runnable (verified `node dist/index.js` binds the port).

- [x] **Task 3 — Provider + service layer (AC: 3, 4, 6)** [DD §5.1, §5.2]
  - [x] `providers/translation-provider.ts` — define a `TranslationProvider` interface (`translate(text, targetLang): Promise<string>`) and a Google implementation using `@google-cloud/translate` **v2 Basic** (`const { Translate } = require('@google-cloud/translate').v2` / ESM import equivalent; `new Translate({ projectId: GCP_PROJECT_ID })`; auth via `GOOGLE_APPLICATION_CREDENTIALS` ADC). **Time-bound the call** to honour the ≤2 s NFR (e.g. `Promise.race` with a timeout). Any vendor failure (timeout, 5xx, rate limit) throws a typed `translation_unavailable` domain error — see Task 4 errors. (DD-13.) Used ESM `import { v2 } from '@google-cloud/translate'`; time-bound via a `withTimeout` race (default 2000 ms).
  - [x] `providers/translations-cache.ts` — define a `TranslationsCache` interface (`get(targetLang, textHash)`, `put(targetLang, textHash, sourceText, translation)`) and a Supabase implementation via `@supabase/supabase-js` using `SUPABASE_SECRET_KEY`. Key is `(target_lang, text_hash)` where `text_hash = sha256(text)` (Node `crypto.createHash('sha256')`). (DD §6 `translations` table.) Uses `.maybeSingle()` for get and an idempotent `.upsert(..., { onConflict: 'target_lang,text_hash' })` for put.
  - [x] `services/translation-service.ts` — orchestrates: compute `text_hash`; **cache get** → hit returns immediately (AC4, no vendor call); miss → call provider, **cache put** on success, return result (AC3). On provider failure, do **not** cache and do **not** retry the vendor (AC6). Depends only on the two interfaces (so it is unit-testable with mocks — DD-11). Cache get/put are best-effort (T-30): a read error falls through to the vendor, a write error is logged but does not fail the request.
  - [x] `providers/supabase.ts` — a small factory for the service-role Supabase client (single instance). Built with `persistSession:false`/`autoRefreshToken:false` (stateless backend).

- [x] **Task 4 — HTTP layer: app factory, route, error mapping (AC: 1, 5, 6, 7)** [DD §5.1, §5.4]
  - [x] `services/errors.ts` — a `DomainError` class carrying an `ErrorCode` (from shared) + message. Helper constructors for the codes this story uses (`validation_failed`, `translation_unavailable`, and `service_unavailable` for cache outages — see Dev Notes). (Written in Task 3's pass since the provider depends on it.)
  - [x] `http/error-handler.ts` — a Hono `onError` handler mapping `DomainError` → `{ error: { code, message } }` with the correct status (`validation_failed` 400, `translation_unavailable` 503, `service_unavailable` 503, `internal` 500, plus the rest of the set for later stories). **Any unknown/uncaught error maps to `internal` (500) with a generic message** — never leak internals (AC7). Log the real cause server-side only. Implemented with a full `Record<ErrorCode, ContentfulStatusCode>` map.
  - [x] `http/routes/translate.ts` — `POST /translate`: parse body, validate with `TranslateRequestSchema.safeParse` (shared); on failure throw `validation_failed` (AC5, AC7); on success call the translation service and return `{ translation }`. Malformed JSON body is also caught → `validation_failed`; the 400 message is built from safe Zod field-level issues only.
  - [x] `app.ts` — a `createApp(deps)` factory that wires routes + `onError` and **accepts the service/provider as injected dependencies** so tests can pass mocks. Export it for Vitest (do not call `serve()` here).
  - [x] `index.ts` — bootstrap only: `loadEnv()`, build real deps (Google provider + Supabase cache), `createApp(...)`, `serve(...).on('error', …)`.

- [x] **Task 5 — Provision the `translations` cache table (AC: 3, 4)** [DD §6]
  - [x] Add the SQL for the `translations` table (columns `target_lang text`, `text_hash text`, `source_text text`, `translation text`, `created_at timestamptz default now()`; PK `(target_lang, text_hash)`) as a checked-in file under `packages/backend/` (e.g. `migrations/001_translations.sql`) and apply it to the Supabase project. This is the only table 2.1 needs; `videos`/`cards`/`profiles` belong to Story 3.4. Note in the story file whether you applied it or left it for manual apply (creds-dependent). **Checked in at `packages/backend/migrations/001_translations.sql`; NOT applied — left for manual apply (no Supabase creds available in this environment).** Idempotent (`create table if not exists`), so it is safe to apply as-is.

- [x] **Task 6 — CI ordering for the shared build (AC: 8)** [.github/workflows/ci.yml]
  - [x] Add a `pnpm --filter shared build` step **before** the existing typecheck and test steps, so downstream packages resolve shared's `dist/` (extension + backend typecheck and all Vitest runs now resolve `@say-again/shared` to compiled output, not source). Without this, CI typecheck/test will fail to resolve `@say-again/shared` after Task 1's `exports` change. Added a "Build shared" step right after install, before all typecheck/test steps.

- [x] **Task 7 — Backend unit tests (Vitest + Hono test client) (AC: 3, 4, 5, 6, 7)** [DD-11, ~80% backend coverage]
  - [x] Test the route via the app factory with **mocked** `TranslationProvider` and `TranslationsCache` (no real network): cache hit returns cached + provider never called (AC4); cache miss calls provider + writes cache + returns `{ translation }` (AC3); `text` over cap and `targetLang` not in list → 400 `validation_failed` (AC5); provider throws → 503 `translation_unavailable`, cache not written (AC6); error responses always match `{ error: { code, message } }` and leak no internals (AC7). `translate.test.ts` (9 tests) + a focused `translation-service.test.ts` (5 tests, incl. T-30 best-effort cache read/write failure).
  - [x] Test `loadEnv()` fail-fast naming the missing variable (AC2) and the success path (AC1). `env.test.ts` (5 tests).
  - [x] Use Hono's `app.request(...)` test client (no server bind needed). Backend `test` script is already `vitest run --passWithNoTests`; Vitest's default node environment is correct — no config file needed unless you add one. No config file added. **All 19 backend tests pass; extension's 50 tests still green (no regressions).**

- [x] **Task 8 — Document trade-offs & close carry-forward debt** [memory: document MVP trade-offs]
  - [x] Add a `considerations.md` entry (next T-id) for the **cache best-effort decision** (Dev Notes) and reaffirm **T-17** (`/translate` public, no per-IP rate limiting in MVP). Added **T-30** (cache best-effort) and a Notes bullet reaffirming T-17 as shipped in 2.1.
  - [x] Update `deferred-work.md`: mark the two Story-1.1 items (shared raw-`.ts` exports; backend `serve()` error handler) **RESOLVED in 2.1**. Both struck through with a RESOLVED-2026-06-21 note.

- [x] **Task 9 — Verification**
  - [x] `pnpm install` → `pnpm --filter shared build` → `pnpm typecheck` (all three packages) → `pnpm test` all green. All green; `pnpm-lock.yaml` updated (CI `--frozen-lockfile` will pass). Typecheck/test run per-package (the root `--filter '*'` glob doesn't match under the local PowerShell; CI runs per-package, which is the path that matters).
  - [x] Optional live smoke (only if real Supabase + Google creds are available): start the backend and `POST /translate` a short phrase, confirm a fresh call returns `{ translation }` and a repeat is served from cache (faster, no vendor call). If creds are unavailable, note that the live smoke is deferred and rely on the mocked tests + manual review. **Live `/translate` smoke deferred — no real Supabase/Google creds available.** Did run two credential-free smokes on the compiled `dist/`: missing env → exit 1 naming the vars (AC2), and full (fake) env → server binds and prints "Backend running" (AC1). Vendor/cache behavior is covered by the 19 mocked tests.

## Review Findings

_Code review 2026-06-22 (bmad-code-review, 3-layer adversarial: Blind Hunter / Edge Case Hunter / Acceptance Auditor). Triage: 1 decision-needed, 5 patch, 1 deferred, 7 dismissed as noise/handled. Acceptance Auditor: all 8 ACs satisfied (AC8 only at the contract/compile level — extension imports shared in 2.4)._

### Decision needed
- [x] [Review][Decision] No body-size limit before `JSON.parse` on the public `/translate` — **RESOLVED 2026-06-22 (Lev): close now + document.** Added Hono `bodyLimit` (16 KB) in `createApp` (`packages/backend/src/app.ts`), enforced before parsing; oversized body → `validation_failed` (400) via the central `onError` seam. New test in `translate.test.ts` proves the guard fires before Zod (provider not called). Decision recorded in `docs/mvp/dd.md` §5.3 (`POST /translate`): distinct from T-17's deferred rate-limiting/quotas (those bound vendor spend; this bounds parse-time memory), so it ships in MVP.

### Patch
_All 5 applied + tested in the review fix pass (2026-06-22). Backend 22/22, extension 50/50, all typecheck green._
- [x] [Review][Patch] Whitespace-only `text` passes validation [packages/shared/src/translate.ts:13] — **FIXED:** added `z.regex(/\S/, …)` check to `TranslateRequestSchema.text` (partial match, no mutation) so `"   "` → 400 `validation_failed`. New route test asserts the provider is not called.
- [x] [Review][Patch] Empty/non-string vendor result cached and returned as a 200 [packages/backend/src/providers/translation-provider.ts:50; packages/backend/src/services/translation-service.ts:42] — **FIXED:** provider now throws (→ `translation_unavailable`) on an empty/non-string vendor result instead of caching it; the service treats an empty cached value as a miss (`cached !== null && cached.length > 0`) so a legacy/poisoned row self-heals. New service test covers the empty-cache-as-miss path.
- [x] [Review][Patch] Startup dependency construction sits outside the fail-fast guard [packages/backend/src/index.ts:27] — **FIXED:** Supabase/Google client construction + `createApp` wrapped in try/catch → `console.error` + `process.exit(1)`, matching the env guard.
- [x] [Review][Patch] `PORT` accepts hex/non-decimal strings [packages/backend/src/config/env.ts:38] — **FIXED:** `resolvePort` now requires `^\d+$` (strict base-10) before the range check, rejecting `0x1F`/floats. Existing PORT tests still green.
- [x] [Review][Patch] Story File List is incomplete [this story doc] — **FIXED:** added `docs/mvp/dd.md`, `_bmad-output/planning-artifacts/epics.md`, and `.gitignore` to the File List above.

### Deferred
- [x] [Review][Defer] Vendor timeout does not cancel the underlying Google request [packages/backend/src/providers/translation-provider.ts:20] — `withTimeout` rejects after 2 s but the SDK call keeps running (no `AbortController`); the ≤2 s client-latency NFR is honored, but vendor work/quota is not bounded. `@google-cloud/translate` v2 `.translate()` exposes no easy abort — accepted MVP limitation, documented.

## Dev Notes

### Architecture compliance (DD §5 — read these, they are the contract)
- **Three layers, never skip one** (DD §5.1): HTTP (Hono — routing, Zod validation, error mapping; *no business logic*) → Service (vendor-agnostic orchestration; depends only on provider interfaces) → Provider (the *only* code importing a vendor SDK). This boundary is the whole point of DD-04: Supabase/Google are swappable behind one adapter each.
- **Error contract is a clean seam** (DD §5.4): the service throws typed **domain errors** carrying a `code`; one Hono `onError` maps them to `{ status, code, message }`. Services never build HTTP responses; the HTTP layer never embeds business rules.
- **Translation failure is a contract, not a crash** (DD §5.4, §4.6): vendor timeout/5xx/rate-limit → `translation_unavailable` (503), result **not cached**, **no vendor retry by the backend**. This is the client's signal (Story 2.3) to save the card `pending` and retry later — so getting this exact behavior right matters downstream.
- **`/translate` is public** (DD §5.3, §9, T-17): translation is shown to anonymous users, so this endpoint takes **no auth token** — do not add an auth middleware to it. Cost/abuse is bounded by the input cap (Zod), the cache, and a vendor-side spend cap. Per-IP rate limiting is explicitly deferred (T-17) — do not build it.
- **No internal leakage** (AC7, DD §5.4): `internal` (500) returns a generic message; the real cause is logged server-side only. `validation_failed` may echo a safe field-level message but never a stack/SDK error.

### shared/ build trap (why Task 1 is first — retro "Significant Discoveries", deferred-work.md)
Today `packages/shared/package.json` sets `main`/`exports` to `./src/index.ts`. While shared exported only *types* (fully erased at compile time) this was dormant. The moment the **backend imports a runtime value** from shared (the Zod schema, the language list, the error-code constant — all of which this story adds), an unbuilt shared breaks: backend `tsc` typecheck can't resolve the new `exports` target if `dist/` doesn't exist, and a real Node ESM run would try to execute a `.ts`. Fix = give shared a real `dist/` build and point `exports` at `./dist/index.js` with a `types` condition (Task 1), and build shared first in CI (Task 6). After any change to `shared/` you must re-run `pnpm --filter shared build` for downstream typecheck/test to see it — call this out in the File List / Completion Notes so the next story knows. (Optional DX nicety, not required: a `"development"`/source export condition so `wxt dev` reads `src/` — skip for MVP unless it bites.)

### Library / framework versions (use what's installed; do not bump unasked)
- **Hono `^4.6`** + **`@hono/node-server` `^1.13`** — already in `packages/backend/package.json`. Use `app.request()` for tests, `serve()` only in `index.ts`.
- **Zod**: installed `zod@3.25.76`, which ships Zod 4 under the **`zod/v4-mini`** subpath (confirmed present). Import `import * as z from 'zod/v4-mini'`. The v4 *Mini* API is functional (`z.string().check(z.maxLength(n))`, `z.enum(tuple)`) and differs from classic Zod — if unsure of exact syntax, check current docs via context7 (`zod`) rather than guessing. (A-06, DD-12.)
- **New backend deps to add**: `@supabase/supabase-js` (translations cache via service-role key) and `@google-cloud/translate` (v2 Basic — use the `.v2.Translate` client). Add to `packages/backend/package.json` dependencies; `pnpm install`.
- **Node 24** runtime (DD-04); CI runs Node 24. Use built-in `crypto` for sha256 — no extra dep.
- TypeScript `^5.5`, `strict: true`, `moduleResolution: bundler`, ESM throughout (matches existing tsconfigs).

### Text-length cap & language list (concrete choices)
- **`text` cap: 1000 chars** recommended — comfortably covers a multi-line caption selection while bounding per-call vendor cost (T-17). It's a single constant in shared; adjust if product wants tighter. Min length 1 (reject empty).
- **`SUPPORTED_LANGUAGES`**: a curated subset of Google v2 target languages (the list is the single source of truth, T-16; adding a language later needs an extension release — that's the accepted trade-off). Start with a sensible common set (e.g. `ru, en, es, fr, de, it, pt, pl, uk, tr, ar, hi, zh, ja, ko, nl, sv, cs` …) with English labels; membership is a product choice, so pick a reasonable starter set and note it's extensible. The backend only needs the codes for `z.enum`; the labels are for the Story 2.4 picker.

### Cache is best-effort (NEW trade-off — record in considerations.md, Task 8)
DD §5.4 says a transient backing-store failure is `service_unavailable`. For `/translate` specifically, recommend treating the cache as an **optimization**: a cache **read** error falls through to the vendor (still translate), and a cache **write** error is logged but does not fail the request (the translation is already computed and returned). This keeps a public, paid endpoint working when only the cache DB hiccups. Document this as the deliberate MVP choice; reserve `service_unavailable` in the code set for the auth/cards paths in Epic 3. (If you prefer strict DD §5.4 adherence — cache failure → 503 — that's defensible too; either way, **record the decision** in considerations.md.)

### Testing standards (DD-11)
- Backend endpoints are the critical boundary → **~80% coverage**, Vitest + Hono test client, providers mocked at their interfaces. No real Google/Supabase calls in unit tests.
- Keep `loadEnv()` and the translation service pure/injectable so they test without a process or network. Mirror the Epic-1 pattern of injecting collaborators for determinism (e.g. `buildCard(phrase, info, now)` injects `now`).

### Project Structure Notes
Backend has no structure yet beyond `src/index.ts`. Proposed layout (aligns with DD §5.1 layering):
```
packages/backend/src/
  index.ts                       — bootstrap: loadEnv → real deps → createApp → serve().on('error')
  app.ts                         — createApp(deps): routes + onError; exported for tests (no serve())
  config/env.ts                  — loadEnv(): validate required vars, fail-fast
  http/
    error-handler.ts             — onError: DomainError → { error:{code,message} } + status
    routes/translate.ts          — POST /translate: Zod validate → service → { translation }
  services/
    errors.ts                    — DomainError(code, message) + helpers
    translation-service.ts       — cache-get → vendor → cache-put; no-cache/no-retry on failure
  providers/
    supabase.ts                  — service-role client factory
    translations-cache.ts        — TranslationsCache iface + Supabase impl
    translation-provider.ts      — TranslationProvider iface + Google v2 impl (time-bounded)
  migrations/001_translations.sql
  *.test.ts                      — colocated (env, translation-service, translate route)
packages/shared/src/
  index.ts                       — barrel
  errors.ts                      — ErrorCode set + ApiError
  languages.ts                   — SUPPORTED_LANGUAGES + codes/type
  translate.ts                   — TranslateRequestSchema (zod/v4-mini) + types
```
Variances from DD: none structural — DD describes the layers conceptually; the filenames above are an implementation choice consistent with them. Record any deviation you make.

### References
- [Source: _bmad-output/planning-artifacts/epics.md#Story 2.1] — ACs (verbatim above) and Epic 2 scope.
- [Source: docs/mvp/dd.md#5. Backend Design] — §5.1 layering, §5.2 boundaries (TranslationProvider, translations cache), §5.3 `POST /translate`, §5.4 error contract + code set, §5.5 env vars.
- [Source: docs/mvp/dd.md#6. Data Model] — `translations` table `(target_lang, text_hash)` PK.
- [Source: docs/mvp/dd.md#DD-12 / DD-13 / DD-04 / DD-05] — Zod 4 Mini, Google v2 Basic, single Node service, Supabase behind Node.
- [Source: _bmad-output/planning-artifacts/epics.md#Additional Requirements] — A-05, A-06, A-07, A-16, A-17, A-18.
- [Source: docs/mvp/considerations.md] — T-16 (static language list), T-17 (public `/translate`, deferred rate limiting).
- [Source: _bmad-output/implementation-artifacts/epic-1-retro-2026-06-21.md] — action items 3 (shared dist build) & 4 (backend env/error handler), folded into Tasks 1 & 2.
- [Source: _bmad-output/implementation-artifacts/deferred-work.md] — the two Story-1.1 items this story resolves.
- [Source: packages/shared/src/index.ts] — current placeholder `ErrorCode`/`ApiError` to replace.
- [Source: packages/backend/src/index.ts] — current skeleton to extend (hardcoded port, no error handler).

## Previous Story Intelligence (Epic 1 carry-forward)
- **One commit = one story, on this branch.** Already on `story/2-1-backend-translate-endpoint` (off `mvp-code-qa`). Keep the story doc + sprint-status change + code on this branch; merge to `mvp-code-qa` only when code-review closes (that merge marks the story `done`). Do **not** commit/push unless Lev explicitly asks. (Epic-1 retro action item 1; memory.)
- **Inject collaborators for determinism** — Epic 1 made pure functions testable by injecting `now`/adapters/storage. Do the same for `loadEnv`, the service, and the providers (mock at interfaces). This is how the backend hits DD-11's ~80% without real network.
- **Forward-prepared shape**: `StoredCard` (`packages/extension/src/lib/storage/card.ts`) already carries `translation`, `translation_status` (`'pending'|'done'`), `translation_lang`. Story 2.2 fills these from this endpoint's `{ translation }`; the field names/semantics there are the contract your response must satisfy.
- **Scope discipline** — every Epic 1 story had an explicit "IS NOT" list and held it. See below.

### This story IS NOT (explicit out-of-scope — defer, don't build)
- No extension-side UI, translation client, or background-worker wiring (Stories 2.2/2.3).
- No native-language setting or first-run picker UI (Story 2.4) — this story only defines the language *list* in shared.
- No auth, no token verification, no `/cards`, `/profile`, `/auth/*`, Stripe, or any other endpoint (Epics 3–4). Only `POST /translate`.
- No per-IP rate limiting / per-account quotas on `/translate` (T-17, deferred).
- No `videos`/`cards`/`profiles` tables (Story 3.4) — only the `translations` cache table.

### Latest tech notes
- `@google-cloud/translate` **v2 Basic**: `const { Translate } = require('@google-cloud/translate').v2; const t = new Translate({ projectId }); const [translation] = await t.translate(text, targetLang);`. Credentials resolve from `GOOGLE_APPLICATION_CREDENTIALS` (ADC) — do not pass keys in code. Wrap with a timeout to honour ≤2 s.
- `zod/v4-mini` is the tree-shakeable functional API; it is **not** the classic `zod` default export. Verify exact `check`/`enum` syntax via context7 if anything fails to compile.

## Dev Agent Record

### Agent Model Used
claude-opus-4-8 (Claude Code, BMad dev-story workflow)

### Debug Log References
- `zod/v4-mini` API confirmed at runtime before use: `z.object`, `z.string().check(z.minLength, z.maxLength)`, `z.enum(tuple)`, `.safeParse` all behave as the story specified.
- `shared/dist` initially emitted extensionless relative imports (`from './languages'`), which Node ESM rejects under `"type": "module"`. Fixed by using explicit `.js` extensions in source barrel/imports; re-verified `node dist/index.js` runs clean.
- Credential-free bootstrap smokes on compiled `dist/`: no env → `[startup] Missing required environment variable(s): …` + exit 1 (AC2); fake env + `PORT=3999` → `Backend running on http://localhost:3999` (AC1).

### Completion Notes List
- **Three-layer backend stood up behind `POST /translate`** (DD §5.1): HTTP (`app.ts`, `http/`) → service (`services/translation-service.ts`) → providers (`providers/`). The service depends only on the `TranslationProvider` / `TranslationsCache` interfaces, so the 19 backend tests run fully mocked (no Google/Supabase network).
- **`shared/` is now a real cross-package contract** (AC8): builds to `dist/`, `exports` point at compiled JS with a `types` condition, error-code set + language list + Zod translate schema defined once and consumed by the backend. Extension has no source import of shared yet, so replacing the placeholder `ErrorCode` was safe.
- **Two Epic-1 carry-forward debts closed** (retro items 3 & 4): shared raw-`.ts` exports and the backend `serve()` error handler — both struck through in `deferred-work.md`.
- **Deliberate decisions worth a reviewer's eye:**
  - Added `"type": "module"` to the backend and `.js` import extensions so the compiled `dist/` is Node-ESM-runnable (not just dev/tsx). In-scope bootstrap hardening; consistent with the shared fix.
  - Cache is **best-effort** on `/translate` (new trade-off **T-30**): read error → fall through to vendor; write error → logged, request still succeeds. A narrowing of DD §5.4 for this one public/paid endpoint; recorded in `considerations.md`.
  - `loadEnv` requires only the **four** vars this story needs; auth/Stripe/JWT vars (DD §5.5) are deferred to Epics 3–4 (scope discipline).
  - Added `@types/node` to the backend (explicit, for `process`/`crypto`/`NodeJS.*` typings).
- **NOT applied:** `migrations/001_translations.sql` is checked in but not run against Supabase (no creds here). Idempotent — safe to apply. **Live `/translate` smoke deferred** for the same reason; covered by mocked tests.
- **Zod bumped to standalone `zod@4.4.3`** (at Lev's request, 2026-06-21). The story shipped against the pre-installed `zod@3.25.76`, whose `zod/v4-mini` subpath is already Zod 4 (core reports `4.0.0`) — so the code was on Zod 4 the whole time and the bump changed no validation logic. Only two edits: `packages/shared/package.json` `zod` range `^3.25.0` → `^4.4.3`, and the import in `translate.ts` `zod/v4-mini` → `zod/mini` (the canonical Mini subpath in the standalone v4 major; `zod/v4-mini` still exists there as an alias). Re-verified: shared builds + runs under Node ESM, all three packages typecheck, backend 19/19 and extension 50/50 green.
- **Reminder for the next story:** after any change under `packages/shared/src/`, re-run `pnpm --filter shared build` or downstream typecheck/test will resolve stale `dist/`. Zod Mini import path is now `zod/mini` (standalone zod@4).

### File List
**New — `packages/shared/`**
- `packages/shared/src/errors.ts`
- `packages/shared/src/languages.ts`
- `packages/shared/src/translate.ts`

**New — `packages/backend/`**
- `packages/backend/src/app.ts`
- `packages/backend/src/config/env.ts`
- `packages/backend/src/config/env.test.ts`
- `packages/backend/src/http/error-handler.ts`
- `packages/backend/src/http/routes/translate.ts`
- `packages/backend/src/http/routes/translate.test.ts`
- `packages/backend/src/providers/translation-provider.ts`
- `packages/backend/src/providers/translations-cache.ts`
- `packages/backend/src/providers/supabase.ts`
- `packages/backend/src/services/errors.ts`
- `packages/backend/src/services/translation-service.ts`
- `packages/backend/src/services/translation-service.test.ts`
- `packages/backend/migrations/001_translations.sql`

**Modified**
- `packages/shared/src/index.ts` (barrel → real exports, `.js` extensions)
- `packages/shared/package.json` (`type`/`main`/`types`/`exports`/`build`)
- `packages/shared/tsconfig.json` (`declaration: true`)
- `packages/backend/src/index.ts` (env fail-fast + real deps + `serve().on('error')`)
- `packages/backend/package.json` (`type: module`, new deps, `@types/node`)
- `.github/workflows/ci.yml` (Build shared before typecheck/test)
- `docs/mvp/considerations.md` (T-30 + T-17 reaffirm)
- `_bmad-output/implementation-artifacts/deferred-work.md` (2 items RESOLVED)
- `_bmad-output/implementation-artifacts/sprint-status.yaml` (2.1 → review)
- `pnpm-lock.yaml` (new backend deps)
- `docs/mvp/dd.md` (`SUPABASE_SERVICE_ROLE_KEY` → `SUPABASE_SECRET_KEY` rename; §5.3 body-size guard added in review)
- `_bmad-output/planning-artifacts/epics.md` (`SUPABASE_SERVICE_ROLE_KEY` → `SUPABASE_SECRET_KEY` rename in the AC text)
- `.gitignore` (`.env*` + GCP-credential file ignores)

## Change Log
| Date | Change |
|---|---|
| 2026-06-21 | Story 2.1 implemented: `shared/` cross-package contract (error codes, language list, Zod translate schema) + real `dist/` build; backend three-layer architecture behind `POST /translate` (env fail-fast, Google v2 provider, Supabase `translations` cache, best-effort caching T-30); 19 backend unit tests; CI builds shared first; closed 2 Epic-1 carry-forward debts. Status → review. |
| 2026-06-21 | Bumped `zod` `^3.25.0` → `^4.4.3` (standalone Zod 4 major) at Lev's request; import `zod/v4-mini` → `zod/mini`. No validation-logic change (code was already on Zod 4 via the `v4-mini` subpath of 3.25.76). All typecheck/tests re-verified green. |
