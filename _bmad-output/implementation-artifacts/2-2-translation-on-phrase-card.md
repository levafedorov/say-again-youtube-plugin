---
baseline_commit: dec7025
---

# Story 2.2: Translation on Phrase Card

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As a language learner,
I want to see an automatic translation of any selected phrase on the phrase card as soon as it opens,
so that I understand the phrase's meaning before deciding whether to save it.

> This is the **first extension-side story of Epic 2** and the first time the extension talks to the backend. Story 2.1 built `POST /translate` + the `shared/` contract. This story wires the **content script → background worker → `POST /translate`** path (DD §4.1, §4.6), renders the translation (with a loading indicator) on the phrase card, and persists the translation onto the `StoredCard` at save time. The `pending`/auto-retry path is **Story 2.3**; the native-language **picker UI + first-run prompt** are **Story 2.4** — this story introduces the `native_language` storage field it reads but builds no picker.

## Acceptance Criteria

1. **Given** the phrase card opens after subtitle text selection and a native language is configured, **When** the card renders, **Then** a loading indicator is shown immediately while the translation request is in flight; the request is sent from the content script via the background worker to `POST /translate`.
2. **Given** `POST /translate` returns successfully, **When** the response arrives, **Then** the translation appears on the phrase card within 2 seconds of selection (within 500 ms when the result was cached); the loading indicator is replaced by the translation text.
3. **Given** I press Save on the phrase card after the translation has loaded, **When** the card is written to `chrome.storage.local`, **Then** the stored record has `translation` = the fetched text, `translation_status` = `"done"`, `translation_lang` = the configured native language at save time.
4. **Given** I press Save while the translation is still in flight, **When** the card is written to `chrome.storage.local`, **Then** the stored record has `translation` = null, `translation_status` = `"pending"`, `translation_lang` = the configured native language at save time; the in-flight request is **not** awaited before confirming the save.
5. **Given** a saved card is opened or visible in the sidebar, **When** the sidebar renders that card, **Then** the stored translation is shown without making another API call.
6. **Given** any translation or sync network call is in flight, **Then** it is non-blocking and never freezes the extension UI or delays phrase capture.

### Acceptance criteria not stated in the epic but required to leave the system working (the dev agent owns these)

7. **Given** `POST /translate` returns `translation_unavailable` (503) **or** the network/backend is unreachable, **When** the card is open, **Then** the loading indicator is replaced by a non-blocking "translation unavailable" affordance (text or the existing inline-banner style) — **never** a thrown error, a frozen card, or a blocked Save. (Full `pending`/auto-retry behavior is Story 2.3; this story must only fail *gracefully*.)
8. **Given** no native language is configured (`native_language` is null), **When** the phrase card opens, **Then** **no** translation request is sent and the card renders exactly as today (phrase + actions, no loading indicator, no error). The first-run prompt that resolves the null case is Story 2.4 — do not build it here.
9. **Given** the translation request is in flight and I dismiss the card (Esc / outside-click / "×") or select a new phrase, **When** the response later arrives, **Then** it is discarded for the dismissed/superseded selection — no state from a stale request is applied to the current card (no race, no leak).

## Tasks / Subtasks

> **Read Dev Notes → "Architecture compliance" and "The 2.2 ↔ 2.4 seam" before starting.** The single biggest risk here is putting network/fetch in the wrong place (it MUST be the background worker, DD §4.1/§8) and the second is the `native_language` ordering with Story 2.4.

- [x] **Task 1 — Backend base URL via WXT build-time env (AC: 1)** [DD §5.5, NFR16]
  - [x] The extension build needs the **backend base URL** as a public build-time value (DD §5.5: "the extension build needs only public values — the backend base URL … injected at build time via WXT env, never secrets"). Use WXT's env convention: a variable prefixed `WXT_`, read as `import.meta.env.WXT_BACKEND_URL` (confirmed via WXT docs — only `WXT_`/`VITE_`-prefixed vars are exposed to runtime code).
  - [x] Add a tiny config accessor (e.g. `packages/extension/src/lib/config.ts`) exporting `BACKEND_URL = import.meta.env.WXT_BACKEND_URL ?? 'http://localhost:3000'` so a missing `.env` still works in local dev. Do **not** read `import.meta.env` scattered across files.
  - [x] Add `packages/extension/.env` with `WXT_BACKEND_URL=http://localhost:3000` (note: `.env*` is already git-ignored — Story 2.1). Also add `packages/extension/.env.example` (committed) documenting the variable so the value is discoverable.
  - [x] **Backend reachability decision (record it).** Chose **host_permissions** (recommended). Added `http://localhost:3000/*` to `wxt.config.ts` `host_permissions`. Documented as T-31 in considerations.md.
  - [x] Keep it **minimum permissions** (NFR16): scoped to `http://localhost:3000/*` only — never `<all_urls>`.

- [x] **Task 2 — `native_language` in the Settings storage shape (AC: 1, 3, 4, 8)** [DD §4.4, A-12, T-25]
  - [x] `packages/extension/src/lib/storage/settings.ts`: added `native_language: string | null`; `native_language: null` default; `SETTINGS_SCHEMA_VERSION` → 2; updated forward-reference comment.
  - [x] `packages/extension/src/lib/storage/settings-repository.ts`: added v2 migration `2: (old) => ({ ...old, native_language: null })`; updated version to 2; updated comments.
  - [x] `packages/extension/src/stores/settings.ts`: added `nativeLanguage` ref; hydrated in `hydrate()`; added `setNativeLanguage(code: string | null)` action; updated `persist()` to include `native_language`.
  - [x] Updated `settings.test.ts`: 8 tests covering hydration, default, setNativeLanguage, persist.

- [x] **Task 3 — Translation transport: content → background → `POST /translate` (AC: 1, 2, 6, 7, 9)** [DD §4.1, §4.6, §8]
  - [x] Defined internal message contract in `src/lib/messaging/translate-message.ts`: `TranslateMessage` + `TranslateMessageResponse` discriminated union.
  - [x] Background handler in `src/entrypoints/background.ts`: `browser.runtime.onMessage` → calls pure `requestTranslation(deps, req)` in `src/lib/translation/request-translation.ts` with injectable `fetch` + `baseUrl`. Validates with `TranslateRequestSchema.safeParse` before fetch. Returns `true` to keep async channel open.
  - [x] Content-side client in `src/lib/translation/use-translation.ts`: composable wrapping `browser.runtime.sendMessage`; manages `translationState` ref with `idle/loading/done/error` states.
  - [x] Stale-response guard implemented via `currentToken` counter in `useTranslation()`; `resetTranslation()` invalidates in-flight responses.

- [x] **Task 4 — Phrase card translation UI (AC: 1, 2, 7, 8)** [UX-DR1, DD §4.8]
  - [x] `PhraseCard.vue`: added `translationState: TranslationState` prop; translation region between phrase text and actions. `loading` → "…" indicator; `done` → plain `{{ text }}`; `error` → muted "Translation unavailable". Never `v-html` (NFR15).
  - [x] `App.vue`: `useTranslation()` composable called in setup; `watch(selectedPhrase, ...)` calls `resetTranslation()` then `translate()` if `nativeLanguage` is set (AC 8). `PhraseCard` receives `:translation-state="translationState"`. Translation fires async, card appears immediately.
  - [x] `resetTranslation()` also called in `onUnmounted()` to clean up in-flight requests on teardown.

- [x] **Task 5 — Persist translation on Save (AC: 3, 4)** [card.ts, phrases store, NFR7]
  - [x] `card.ts`: exported `TranslationSnapshot { translation, status, lang }`; `buildCard()` now requires `snapshot` parameter; fields populated from snapshot.
  - [x] `phrases.ts` `save(phrase, info, snapshot)`: threads `snapshot` into `buildCard`. Does not await any in-flight request (AC 4).
  - [x] `App.vue` `onSave()`: builds `TranslationSnapshot` from current `translationState.value` + `settingsStore.nativeLanguage` at save time; passes to `phrasesStore.save()`.
  - [x] `card.test.ts`: 7 tests covering pending/done snapshots; `phrases.test.ts`: 2 new tests for done + pending snapshot threading.

- [x] **Task 6 — Sidebar shows the stored translation, no re-fetch (AC: 5)** [Sidebar.vue, FR14]
  - [x] `Sidebar.vue`: added `<p v-if="card.translation">{{ card.translation }}</p>` between phrase and video title. Plain text only (NFR15). No API call — reads straight off `StoredCard`. Null/pending shows nothing.

- [x] **Task 7 — Tests & manual verification (AC: all)** [DD-11, A-08, T-28]
  - [x] **Unit tests added:**
    - `request-translation.test.ts`: 7 tests — 200 ok, 400/503 error codes, fetch rejection → network_error, invalid targetLang/empty/whitespace text → safeParse blocks (no network call).
    - `use-translation.test.ts`: 6 tests — loading→done, error on ok:false, error on throw, reset, stale-response guard (reset before response), stale-response guard (second translate overtakes first).
    - `settings.test.ts`: 8 tests (3 new) — hydrate with nativeLanguage, null default, setNativeLanguage persists, setNativeLanguage keeps hoverToPause.
    - `card.test.ts`: 7 tests (2 new) — done snapshot fields, pending-with-lang snapshot.
    - `phrases.test.ts`: 14 tests (2 new) — done snapshot threaded, pending snapshot threaded.
  - [x] **Verification gate:** `pnpm --filter shared build` ✅ → `pnpm --filter extension typecheck` ✅ → extension tests 72/72 ✅, backend tests 22/22 ✅ (no regressions). Backend untouched (used host_permissions approach).

- [x] **Task 8 — Document trade-offs & update forward-references** [memory: document MVP trade-offs]
  - [x] Added T-31 (host_permissions vs CORS decision) and T-32 (WXT_BACKEND_URL hardcoded vs function-form manifest) to `docs/mvp/considerations.md`.
  - [x] Updated forward-reference comments in `settings.ts` and `settings-repository.ts` to correctly attribute `native_language` field/migration to Story 2.2 and picker/first-run UI to Story 2.4.
  - [x] No DD structural variances. Loading indicator uses "…" (minimal inline indicator) — within UX-DR1 spirit, no separate affordance file needed.

### Review Findings

> Code review 2026-06-22 (adversarial: Blind Hunter + Edge Case Hunter + Acceptance Auditor).
> Acceptance Auditor verdict: **all 9 ACs + all architecture constraints satisfied — pass.**
> Findings below are robustness/hardening; none block the story.

**Patch (resolved 2026-06-22):**

- [x] [Review][Patch] Validate backend success response shape — on HTTP 200 with a missing/empty `translation` field, the success path returned `{ ok: true, translation: undefined }`, rendering a blank "done" card and persisting `translation: null` with `translation_status: 'done'`. **Fixed:** `request-translation.ts` now checks `typeof translation === 'string' && length > 0` and returns `{ ok: false, code: 'translation_unavailable' }` otherwise (symmetry with the request-side `safeParse`). +2 tests (missing field, empty string). (blind+edge) [packages/extension/src/lib/translation/request-translation.ts:37-44]
- [x] [Review][Patch] Guard undefined/missing `sendMessage` response in `useTranslation` — `result.ok` was dereferenced outside the `try/catch`; an `undefined` resolution (background returns `true` but never calls `sendResponse`) threw an uncaught `TypeError` and left the card stuck on "…" forever. **Fixed:** optional-chained `result?.ok` → falsy → `error` state. +1 test (undefined response → error, no throw). Companion (scope the listener's `return true` to the `translate` branch) was **not applied**: WXT's `OnMessageListenerCallback` type requires the callback to return exactly `true` (a `false`/`undefined` return fails typecheck — confirmed), so the client-side guard is the fix; a code comment in `background.ts` documents the constraint. (blind+edge) [packages/extension/src/lib/translation/use-translation.ts:39-43, packages/extension/src/entrypoints/background.ts:6-22]

**Deferred:**

- [x] [Review][Defer] `translation_lang` is snapshotted from live `settingsStore.nativeLanguage` at save time, not from the request's capture-time target language — a `done` card could store text in one language with `translation_lang` set to another if the native language changes between selection and save. [packages/extension/src/entrypoints/content/App.vue:251] — deferred to Story 2.4: no runtime language picker exists in 2.2, so this is near-unreachable; revisit when 2.4 makes mid-session language changes possible (carry target lang inside `TranslationState` and snapshot that, per DD §4.6 "fixed at capture").
- [x] [Review][Defer] `BACKEND_URL` + `host_permissions` localhost fallback ships silently into production builds if `WXT_BACKEND_URL` is unset at build time (no build-time error; field network failures). [packages/extension/src/lib/config.ts:3] — deferred, documented trade-off T-32; add a prod build-time assertion when the production URL is known.
- [x] [Review][Defer] `res.json()` parse failure (non-JSON/empty body on an otherwise-successful round-trip) is caught by the outer `catch` and mislabeled `network_error` — diagnostic-only conflation; the UI still surfaces the correct graceful "unavailable". [packages/extension/src/lib/translation/request-translation.ts:35] — deferred, cosmetic; refine if error telemetry distinguishes transport vs content faults.

**Dismissed as noise / by-design (7):** error→`pending` persistence on a failed translation (spec-intended per AC 7 + Dev Notes — the `pending` card is exactly what Story 2.3 retries; live UI still distinguishes error "unavailable" from loading "…"); `pending`/null persisted when no native language configured (matches pre-2.2 baseline default; native-language UX is Story 2.4); `nativeLanguage as SupportedLanguageCode` cast (runtime-guarded by `safeParse`, fails gracefully; only writer is the 2.4 picker constrained to `SUPPORTED_LANGUAGE_CODES`); v2 migration spreads untyped `old` (v1 fallback guarantees `hover_to_pause`); background `msg.text`/`msg.targetLang` taken from an unvalidated cast (`safeParse` backstop); Auditor F1 (error `code` dropped at the UI boundary — deliberate, transport layer preserves it for 2.3); Auditor F2 (`validation_failed` → generic affordance — cannot occur, same schema validates before send, non-blocking).

## Dev Notes

### Architecture compliance (read these — they are the contract)
- **Network is the background worker's job, full stop** (DD §4.1, §4.6, §8). Content script → `browser.runtime.sendMessage` → background `fetch`. This keeps the page context free of network/secret logic (NFR13/NFR14) and is also what makes the host_permissions/CORS story clean (a background fetch to a `host_permissions` origin skips CORS). Putting `fetch` in `content/App.vue` or a store is the canonical mistake to avoid here.
- **The `shared/` contract is already built** (Story 2.1): import `TranslateRequestSchema`, `TranslateRequest`, `TranslateResponse`, `ErrorCode`, `SupportedLanguageCode`, `SUPPORTED_LANGUAGES` from `@say-again/shared`. Branch the client on `code` (typed), never on `message` (DD §5.4). If you ever touch `packages/shared/src/`, re-run `pnpm --filter shared build` or downstream typecheck resolves stale `dist/` (Story 2.1 "shared/ build trap").
- **Error contract → client behavior** (DD §4.9): `translation_unavailable` (503) is the *expected* signal to save `pending` and retry (Story 2.3). For **this** story, `translation_unavailable` and raw network failure both resolve to AC 7's graceful "unavailable" affordance + a `pending` card on Save. `validation_failed` should never occur (you validate with the same schema before sending) — if it does, treat as a bug, non-blocking message.
- **Local-first, non-blocking** (NFR6, NFR7, NFR9, DD §4.9): the translation request must never freeze the UI, block capture, or gate Save. Save confirmation is gated on the **local write** completing, not the translation (Story 1.4 already does this — don't regress it).
- **XSS** (NFR15): translation text is third-party content — render with `{{ }}` only, never `v-html`.

### The 2.2 ↔ 2.4 seam (why `native_language` lands here)
Story 2.2's ACs require reading a *configured* native language (the `targetLang`) and stamping `translation_lang` at save time. You cannot read a field that doesn't exist, so 2.2 introduces the **data layer**: the `Settings.native_language` field, the v1→v2 migration, and store getter/setter. Story 2.4 ("Native Language Settings & First-Run Prompt") then builds the **searchable picker** and the **first-run prompt** (the UX that *sets* it and that handles the null case interactively). The existing comments in `settings.ts`/`settings-repository.ts` predate this split and attribute the field to 2.4 — update them. When `native_language` is null in 2.2: send no request, render the card as today (AC 8) — 2.4 will replace that null path with the first-run prompt.

### Translation client flow (DD §4.6, verbatim intent)
"On phrase-card open, the client requests a translation via the background worker → `POST /translate`. The translation is persisted with the card on save, so reopening a saved card shows it instantly without another request. If the backend is unavailable the card is saved with `translation_status = pending` and a retry fills it in later." The target language is **fixed at capture** in `translation_lang`; changing the native language later does not re-translate saved cards. (The retry loop itself is Story 2.3 — but the `pending` card you persist here is exactly what 2.3 picks up, so get `translation_lang` right.)

### Existing code you are extending (do not reinvent)
- `components/PhraseCard.vue` — presentational, props-in / emits-out (`play`/`save`/`dismiss`). Add translation **props**, keep it dumb; orchestration stays in `content/App.vue`.
- `entrypoints/content/App.vue` — owns selection lifecycle, the `watch(selectedPhrase, …)` reset, the inline non-blocking banners, `onSave()` (limit pre-check + `saving` guard + write-before-confirm). Hook translation state here.
- `stores/phrases.ts` `save()` — the single save chokepoint (limit pre-check lives here). Thread the translation snapshot through it; keep `CardLimitReachedError` behavior.
- `lib/storage/card.ts` `buildCard()` — pure, `now` injected. Extend its signature, keep purity (deterministic tests).
- `stores/settings.ts` + `lib/storage/settings-repository.ts` — mirror the existing `hover_to_pause` field/`setHoverToPause`/`persist` pattern for `native_language`.
- `components/Sidebar.vue` — render stored `card.translation`; it already renders `phrase_text`/`video_title` as plain text.
- `entrypoints/background.ts` — currently `defineBackground(() => {})`. This is where the `onMessage` + fetch goes.

### Library / framework specifics (use what's installed; do not bump unasked)
- **WXT `^0.19`** — env vars: only `WXT_`-/`VITE_`-prefixed vars reach runtime via `import.meta.env.*`; use `WXT_BACKEND_URL`. `browser` is the WXT-provided cross-browser global (use it over raw `chrome.*`). `browser.runtime.onMessage`/`sendMessage` for content↔background. (Confirmed via WXT docs.)
- **Vue `^3.5` + Pinia `^2.3`** — Composition API, `<script setup>`, CSS Modules in the shadow root (DD-02/DD-03 — no teleport). Reka UI is only for the 2.4 picker; not needed here.
- **Zod 4 Mini** via `@say-again/shared` — import `TranslateRequestSchema`; do not add a `zod` dep to the extension (consume the shared schema). The Mini API is functional; if you call it directly check current docs (zod MCP) — but you should only `.safeParse` here.
- **No new runtime deps expected.** `@wxt-dev/messaging` is *not* installed — use `browser.runtime` directly (a typed wrapper is enough; don't add a dep without asking).
- **TypeScript `^5.5`, strict, ESM.** Node 24 / pnpm workspace.

### Testing standards (A-08, DD-11, T-28)
- Backend endpoints ~80% (only relevant if you take the CORS option — keep backend tests green). **Stores + pure composables ~70%** — the background fetch logic (pure injectable fn), settings store/migration, phrases/`buildCard`, and the content-side client/stale-guard are all unit-testable with mocked `fetch`/`sendMessage`. **YouTube-DOM-coupled code is manual-only** (the live selection → card render). Mirror Story 2.1's injected-collaborators discipline and the T-28 composable harness (`src/test-utils/mount-composable.ts`) if you need to mount the content-side composable.
- Do not attempt to unit-test real `chrome.runtime` round-trips or live DOM — mock the seam.

### Project Structure Notes
Proposed new/changed files (consistent with the existing layout):
```
packages/extension/
  .env                                   — WXT_BACKEND_URL (git-ignored)
  .env.example                           — documents WXT_BACKEND_URL (committed)
  wxt.config.ts                          — host_permissions for backend origin (if chosen)
  src/
    lib/config.ts                        — BACKEND_URL accessor (import.meta.env.WXT_BACKEND_URL ?? localhost)
    lib/messaging/translate-message.ts   — internal message contract (req/resp types)
    lib/translation/use-translation.ts   — content-side client (wraps sendMessage)  [or a plain async fn]
    lib/translation/request-translation.ts (+ .test.ts) — pure background fetch logic (injectable fetch)
    entrypoints/background.ts            — onMessage → requestTranslation
    entrypoints/content/App.vue          — orchestrate loading/done/error + stale guard
    components/PhraseCard.vue            — translation region (loading/done/error, plain text)
    components/Sidebar.vue               — render stored card.translation
    lib/storage/settings.ts             — + native_language, SETTINGS_SCHEMA_VERSION → 2
    lib/storage/settings-repository.ts  — v2 migration (fill native_language: null)
    stores/settings.ts                  — nativeLanguage getter + setNativeLanguage
    lib/storage/card.ts                 — buildCard(..., translationSnapshot)
    stores/phrases.ts                   — save(..., translationSnapshot)
```
Variances from DD: none structural. Record any message-contract or error-copy choice in Completion Notes / `considerations.md`.

### References
- [Source: _bmad-output/planning-artifacts/epics.md#Story 2.2] — ACs (verbatim above) and Epic 2 scope.
- [Source: _bmad-output/planning-artifacts/epics.md#Story 2.3 / Story 2.4] — what is deliberately deferred (retry/pending UI; picker/first-run).
- [Source: docs/mvp/dd.md#4.1 Entrypoints] — background worker owns network/translation routing; content script hosts UI.
- [Source: docs/mvp/dd.md#4.6 Translation client] — request-on-open via background → `POST /translate`; persist with card; pending+retry; `translation_lang` fixed at capture.
- [Source: docs/mvp/dd.md#4.9 Error handling] — `translation_unavailable` → save pending; non-blocking surfacing; client pre-validates with shared schema.
- [Source: docs/mvp/dd.md#5.5 Configuration] — extension build needs the backend base URL via WXT env (public, build-time, never secret).
- [Source: docs/mvp/dd.md#8 / NFR13-15] — secrets/tokens never in page context; UGC rendered as plain text.
- [Source: _bmad-output/planning-artifacts/epics.md#UX-DR1] — translation below phrase text, loading indicator while in flight; must not obstruct controls.
- [Source: packages/shared/src/translate.ts] — `TranslateRequestSchema`, `TranslateRequest`, `TranslateResponse`, `MAX_TRANSLATE_TEXT_LENGTH`.
- [Source: packages/shared/src/errors.ts] — `ErrorCode` set; `ApiError` `{ error:{ code, message } }`.
- [Source: packages/shared/src/languages.ts] — `SUPPORTED_LANGUAGES`, `SupportedLanguageCode`, `SUPPORTED_LANGUAGE_CODES`.
- [Source: packages/extension/src/lib/storage/card.ts] — `StoredCard` shape + `buildCard()` to extend.
- [Source: packages/extension/src/stores/phrases.ts] — `save()` chokepoint + limit/`saving` discipline.
- [Source: packages/extension/src/entrypoints/content/App.vue] — selection lifecycle, banners, `onSave`.
- [Source: packages/extension/src/lib/storage/settings.ts + settings-repository.ts + stores/settings.ts] — settings pattern + the forward-reference comments to update.
- [Source: docs/mvp/considerations.md#T-16/T-17/T-25/T-30] — static language list; public `/translate`; migrate-before-read; best-effort cache.
- [Source: _bmad-output/implementation-artifacts/2-1-backend-service-foundation-and-translate-endpoint.md] — the endpoint/contract this story consumes + injected-collaborators test pattern.

## Previous Story Intelligence (Story 2.1 + Epic 1 carry-forward)
- **One commit = one story, on this branch.** Already on `story/2-2-translation-on-phrase-card` (off `mvp-code-qa`). Keep the story doc + sprint-status change + code on this branch; merge to `mvp-code-qa` only when code-review closes (that merge marks the story `done`). Do **not** commit/push unless Lev explicitly asks. (Epic-1 retro item 1; memory.)
- **The contract from 2.1 is the response you must satisfy.** `POST /translate` returns `{ translation }` (200) or `{ error: { code } }` (400 `validation_failed` / 503 `translation_unavailable`). It does **not** retry the vendor and does **not** cache failures — so a 503 is the client's cue (Story 2.3). The `translations` cache makes repeats fast (AC 2's ≤500 ms cached path).
- **`StoredCard` was forward-prepared in Story 1.4** with `translation` / `translation_status` (`'pending'|'done'`) / `translation_lang` — this story fills them. Field names/semantics are the cross-package contract for the Epic 3 `POST /cards` upload (snake_case mirrors DD §6) — keep them exact.
- **Inject collaborators for determinism** (Epic 1 + 2.1): `buildCard(now)` injects time; do the same for the background fetch (`fetch` + base URL injected) so it tests without network. T-28 composable harness exists if you mount the content-side composable.
- **Best-effort cache (T-30)** is backend-side; from the client's view a 200 is a 200 whether cache hit or vendor call — you only branch on `{ translation }` vs `{ error }`.

### This story IS NOT (explicit out-of-scope — defer, don't build)
- **No `pending` auto-retry / `chrome.alarms` loop / backoff** — Story 2.3. (You persist a `pending` card on failure; you do not retry it.)
- **No pending-translation *visual indicator* / live fill-in on the sidebar** — Story 2.3. (You render stored `translation` text when present; a `null` shows nothing for now.)
- **No native-language picker UI, no searchable autocomplete, no first-run prompt** — Story 2.4. (You add the `native_language` field + getter/setter only.)
- **No auth, tokens, `/cards`, `/profile`, SyncEngine, MergeService** — Epic 3.
- **No per-IP rate limiting / quotas on `/translate`** — T-17 deferred.
- **No re-translation of already-saved cards** when the native language changes (DD §4.6) — each card keeps its save-time translation.

### Latest tech notes
- **WXT env:** `import.meta.env.WXT_BACKEND_URL` (only `WXT_`/`VITE_` prefixes are exposed). `.env` is loaded by WXT automatically; for manifest-time use (host_permissions deriving from env) use the `manifest: () => ({...})` function form.
- **MV3 background fetch + CORS:** a fetch from the (background) service worker to an origin listed in `host_permissions` is granted host access and is **not** subject to CORS. Without host_permissions, the fetch is a normal CORS request and the backend must send `Access-Control-Allow-Origin`. Choose one (Task 1) and record it.
- **`browser.runtime.onMessage` async:** to return a Promise/async response, follow the WebExtension messaging rule (return `true` from the listener for a callback-style async response, or return a Promise) — verify the exact WXT/`browser` form when wiring it.

## Dev Agent Record

### Agent Model Used
claude-sonnet-4-6 (2026-06-22)

### Debug Log References
- TypeScript error in `background.ts`: WXT's `OnMessageListenerCallback` requires return `true` always (not `true | undefined`). Fixed by always returning `true` from the listener — for non-translate messages the port stays briefly open but Chrome cleans it up. Standard pattern in multi-message-type extensions.

### Completion Notes List
- **Backend reachability choice**: host_permissions (`http://localhost:3000/*` added to `wxt.config.ts`). No CORS added to backend (T-31). WXT_BACKEND_URL manifest pattern hardcoded, not derived from env (T-32) — production URL will need to be added manually to both `.env` and `host_permissions`.
- **`native_language` field lands in 2.2** (data layer), picker UI in 2.4. Settings schema v1 → v2 migration fills `null` for existing records.
- **Stale-response guard**: incrementing `currentToken` in `useTranslation()`. `resetTranslation()` bumps token so any in-flight response from the previous selection is discarded on arrival.
- **`buildCard()` now requires `TranslationSnapshot`** — no default. All callers updated. Backward-compatible with `translation: null, status: 'pending', lang: null` snapshot for callers that have no translation.
- **No DD structural variances** in message contract or architecture.

### File List
- `packages/extension/.env` (new — git-ignored, local dev only)
- `packages/extension/.env.example` (new — committed, documents WXT_BACKEND_URL)
- `packages/extension/src/lib/config.ts` (new — BACKEND_URL accessor)
- `packages/extension/wxt.config.ts` (modified — added backend origin to host_permissions)
- `packages/extension/src/lib/storage/settings.ts` (modified — native_language field, SETTINGS_SCHEMA_VERSION 2)
- `packages/extension/src/lib/storage/settings-repository.ts` (modified — v2 migration)
- `packages/extension/src/stores/settings.ts` (modified — nativeLanguage ref + setNativeLanguage)
- `packages/extension/src/stores/settings.test.ts` (modified — 8 tests)
- `packages/extension/src/lib/messaging/translate-message.ts` (new — internal message contract)
- `packages/extension/src/lib/translation/request-translation.ts` (new — pure background fetch logic)
- `packages/extension/src/lib/translation/request-translation.test.ts` (new — 7 tests)
- `packages/extension/src/lib/translation/use-translation.ts` (new — content-side client + stale guard)
- `packages/extension/src/lib/translation/use-translation.test.ts` (new — 6 tests)
- `packages/extension/src/entrypoints/background.ts` (modified — onMessage handler)
- `packages/extension/src/lib/storage/card.ts` (modified — TranslationSnapshot + buildCard signature)
- `packages/extension/src/lib/storage/card.test.ts` (modified — 7 tests)
- `packages/extension/src/stores/phrases.ts` (modified — save(snapshot) signature)
- `packages/extension/src/stores/phrases.test.ts` (modified — 14 tests)
- `packages/extension/src/components/PhraseCard.vue` (modified — translationState prop + UI region)
- `packages/extension/src/components/Sidebar.vue` (modified — card.translation display)
- `packages/extension/src/entrypoints/content/App.vue` (modified — useTranslation, watch, onSave snapshot)
- `docs/mvp/considerations.md` (modified — T-31, T-32 entries)
- `_bmad-output/implementation-artifacts/sprint-status.yaml` (modified — status updates)
- `_bmad-output/implementation-artifacts/2-2-translation-on-phrase-card.md` (this file)

## Change Log
- 2026-06-22: Story 2.2 implemented — translation on phrase card. Wire content→background→POST /translate, WXT env config, native_language settings field (v2 schema), PhraseCard translation UI, save-time snapshot persistence, sidebar stored-translation display. 72 extension tests (was 50), 22 backend tests unchanged.
