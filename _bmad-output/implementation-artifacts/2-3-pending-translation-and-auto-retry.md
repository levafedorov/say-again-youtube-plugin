---
baseline_commit: b8fc27d
---

# Story 2.3: Pending Translation & Auto-Retry

Status: review

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As a language learner,
I want my phrases to be saved immediately even if translation is temporarily unavailable, and have the translation filled in automatically once the service is reachable again,
so that a service outage never blocks my capture workflow.

> **This story builds the background-worker retry subsystem** — the *first* `chrome.alarms` code in the project (A-09, DD §4.7). Story 2.2 already saves a `pending` card on a failed translation and renders stored translations; **2.3 makes those `pending` cards heal themselves**: a periodic `chrome.alarms` wake-up re-requests `POST /translate` for every `pending` card using **that card's** stored `translation_lang`, flips it to `done`, and the sidebar updates live. The riskiest parts are (a) MV3 service-worker lifecycle (no in-memory timers; rebuild work from storage on every revival), (b) the **cross-context write race** between the background worker and the content script (see Dev Notes → "The cross-context write race"), and (c) making the sidebar update **without a reload** across the background→content boundary (`storage.watch`). The native-language **picker UI + first-run prompt** remain **Story 2.4**.

## Acceptance Criteria

1. **Given** `POST /translate` returns `translation_unavailable` (503), **When** I press Save on the phrase card, **Then** the card is saved immediately to `chrome.storage.local` with `translation_status` = `"pending"` and `translation_lang` = the native language configured at save time; the save is confirmed without waiting for translation.
2. **Given** one or more cards have `translation_status` = `"pending"`, **When** the background worker wakes up via `chrome.alarms`, **Then** it retries `POST /translate` for each pending card using **that card's stored `translation_lang`** — not the current native language setting.
3. **Given** a retry for a pending card succeeds, **When** the translation is received, **Then** the card in `chrome.storage.local` is updated (`translation` = result, `translation_status` = `"done"`) and the pending indicator for that card disappears from the sidebar in real time.
4. **Given** retries keep failing due to a persistent outage, **Then** the background worker applies **exponential backoff with a capped number of attempts**; the endpoint is not hammered during prolonged unavailability.
5. **Given** the MV3 browser terminates the background service worker while retries are queued, **When** the worker is revived by the next `chrome.alarms` wake-up, **Then** it rebuilds the retry work queue from `chrome.storage.local` (all `pending` cards) — no pending work is lost due to worker termination.
6. **Given** cards with `translation_status` = `"pending"` are visible in the sidebar, **Then** each shows a distinct visual pending indicator. **And** when a translation is filled in automatically, the indicator disappears without a page reload or manual refresh.

### Acceptance criteria not stated in the epic but required to leave the system working (the dev agent owns these)

7. **Given** a `pending` card whose `translation_lang` is `null` (saved while no native language was configured — Story 2.2 AC 8 path), **When** the retry pass runs, **Then** that card is **skipped** (there is no target language to translate to) and the pass does not throw or mark it failed; it simply remains `pending`. (The first-run prompt that resolves the null-language case is Story 2.4.)
8. **Given** the content script (with its own `cards-repository` instance + serialized write-chain) adds or removes a card **while** the background worker is mid-retry, **When** the worker writes a filled-in translation, **Then** the worker's write must **not** drop the just-added card or resurrect the just-deleted one beyond the narrow unavoidable window (see Dev Notes → "The cross-context write race"). Use a targeted `update(id, …)` read-modify-write at write time, not a stale full-array overwrite.
9. **Given** all `pending` cards have either succeeded or hit the attempt cap (nothing left to retry), **When** the pass completes, **Then** the 1-minute alarm is stopped (or backed off to a slow heartbeat) so the worker is not woken every minute with no work — and it is re-armed when a new `pending` card appears (a fresh save lands one).
10. **Given** a card transitions `pending → done` (or is deleted), **Then** its entry in the retry-bookkeeping store is removed, so retry state never leaks/grows unboundedly and a re-used card id cannot inherit stale backoff state.

## Tasks / Subtasks

> **Read Dev Notes → "The cross-context write race" and "MV3 lifecycle rules" before writing any code.** They are the two things most likely to be done wrong. The whole subsystem must be **rebuildable from `chrome.storage.local` on every worker revival** — no module-level mutable timers/queues that assume the worker stays alive.

- [x] **Task 1 — `alarms` permission + alarm lifecycle in the background worker (AC: 2, 5, 9)** [A-09, DD §4.7, wxt.config.ts]
  - [x] Add `'alarms'` to `permissions` in `packages/extension/src/../wxt.config.ts` (alongside `'storage'`). Keep `host_permissions` unchanged (NFR16).
  - [x] In `entrypoints/background.ts`, **inside** `defineBackground`'s main function (NOT module top-level — see "MV3 lifecycle rules"), register `browser.alarms.onAlarm.addListener` **synchronously** so a revived worker re-attaches it. Name the alarm a single constant (e.g. `TRANSLATION_RETRY_ALARM = 'translation-retry'`).
  - [x] Provide an `ensureAlarm()` / `clearAlarm()` helper: create the alarm with `periodInMinutes: 1` (cross-browser safe minimum — Chrome MV3 clamps sub-minute periods, Firefox min is 1 min) when there is pending work; clear it (or set a long heartbeat) when there is none (AC 9). Use `browser.alarms.create(name, { periodInMinutes: 1 })` — creating with the same name replaces the existing alarm (no duplicates).
  - [x] On `onAlarm` (matching the retry alarm name) → run one retry pass (Task 2). On worker startup (`defineBackground` main body) also call `ensureAlarm()` once after checking storage, so a worker revived for any reason re-arms if pending work exists.

- [x] **Task 2 — The retry pass: pure, injectable, rebuilt-from-storage (AC: 2, 4, 5, 7, 10)** [DD §4.6, §4.9, DD-11]
  - [x] New module `src/lib/translation/retry-pending.ts` exporting a pure-ish `runRetryPass(deps)` that takes injected collaborators so it unit-tests with **no** real network/storage/clock:
    - `getPendingCards(): Promise<StoredCard[]>` (reads `local:cards`, filters `translation_status === 'pending'`),
    - `requestTranslation(req): Promise<TranslateMessageResponse>` (reuse the existing `requestTranslation` bound with `fetch` + `BACKEND_URL`),
    - `updateCard(id, patch): Promise<void>` (Task 4's targeted repo update),
    - `getRetryState()/setRetryState(state)` (Task 3's bookkeeping item),
    - `now(): number`.
  - [x] Each pass: (1) read pending cards = the **source of truth** for "what needs retrying" (AC 5 — the queue is *derived from storage*, never a surviving in-memory list); (2) read retry-state; (3) for each pending card whose `nextAttemptAt <= now` **and** whose attempt count `< MAX_ATTEMPTS`: skip if `translation_lang === null` (AC 7); otherwise call `requestTranslation({ text: card.phrase_text, targetLang: card.translation_lang })`.
  - [x] **On success** (`{ ok: true, translation }`): `updateCard(card.id, { translation, translation_status: 'done', translation_lang: card.translation_lang })`; delete that card's retry-state entry (AC 10).
  - [x] **On failure** (any `{ ok: false }`): increment `attempts`, set `nextAttemptAt = now + backoff(attempts)`. **Exponential backoff with cap** (AC 4): `min(BASE * 2^(attempts-1), MAX_BACKOFF_MS)` with `MAX_ATTEMPTS = 6`. After `MAX_ATTEMPTS`, stop retrying that card this session (leave it `pending`; it stays in the indicator). Constants: `BASE_BACKOFF_MS = 60_000`, `MAX_BACKOFF_MS = 3_600_000`, `MAX_ATTEMPTS = 6`.
  - [x] **Reconcile retry-state against pending cards** (AC 10): drop retry-state entries whose card id is no longer `pending` (done/deleted), so the bookkeeping never grows unbounded or applies stale backoff to a re-used id.
  - [x] After the pass, return enough for the caller to decide alarm cadence (e.g. `{ pendingRemaining: number }`) so Task 1 can `clearAlarm()` when zero (AC 9). "Remaining" counts cards still eligible to retry (pending, not over cap, non-null lang).

- [x] **Task 3 — Retry bookkeeping in a SEPARATE storage item (AC: 4, 5, 10)** [DD §4.7, keep `cards` contract clean]
  - [x] Do **NOT** add `attempts`/`nextAttemptAt` to `StoredCard`. `StoredCard` is the snake_case mirror of the DD §6 `cards` table for the Epic 3 cloud upload (`POST /cards`) — polluting it would leak transient client-only bookkeeping into the cloud schema. (See `card.ts` header comment + Story 2.2 discipline.)
  - [x] New item via a small repository (mirror `cards-repository.ts` / `settings-repository.ts` pattern) — `src/lib/storage/translation-retry-repository.ts` defining `storage.defineItem<TranslationRetryState>('local:translation-retry', { fallback: {}, version: 1 })` where `TranslationRetryState = Record<string /*cardId*/, { attempts: number; nextAttemptAt: number }>`. Persisted so backoff survives worker termination (AC 5). Added `version: 1` + empty `migrations` for consistency with the other items.

- [x] **Task 4 — Targeted `update(id, patch)` in `cards-repository.ts` (AC: 3, 8)** [DD §4.5, T-29, the cross-context race]
  - [x] Add `export function update(id: string, patch: Partial<StoredCard>): Promise<void>` that goes through the **same `enqueue` write-chain** as `add`/`remove`: read current cards, map the matching id to `{ ...card, ...patch }`, write back. Updating an absent id is a no-op (card deleted meanwhile) — do not recreate it.
  - [x] **Critical (AC 8):** the background worker calls `update(id, …)` **at write time, after** the (slow) network round-trip — NOT overwrite the whole array it read before translating. The read-modify-write inside `update` re-reads current storage, so the only lost-update window is the few ms of that op, not the whole network call. Documented as T-33 in considerations.md.

- [x] **Task 5 — Live sidebar fill-in via `storage.watch` (AC: 3, 6)** [DD §4.6 "updating the sidebar", T-29]
  - [x] Add `export function watch(cb: (cards: StoredCard[]) => void): () => void` to `cards-repository.ts`, wrapping `cardsItem.watch((newVal) => cb(newVal ?? []))` (WXT `storage`/defined-item `.watch` returns an unwatch fn — confirmed via WXT docs). This keeps `wxt/storage` access inside the repository (DD §4.5).
  - [x] In `content/App.vue` `onMounted`, subscribe: on change, calls `phrasesStore.setCards(cards)` so the in-memory `cards` ref reflects the background worker's write. **Unwatch in `onUnmounted`** (stored as `unwatchCards`; mirrors the existing listener-cleanup discipline in `App.vue`). This is what makes AC 3/6 "in real time / no reload" true: background writes `local:cards` → watch fires in the content script → store updates → Sidebar re-renders reactively.
  - [x] Phrases store: added `setCards(newCards: StoredCard[])` action (plain assignment — the `byNewest` computed already re-sorts). `hydrate()` path unchanged.

- [x] **Task 6 — Sidebar pending indicator (AC: 6)** [UX-DR10, UX-DR1, Sidebar.vue, NFR15]
  - [x] In `Sidebar.vue`, render a distinct **pending indicator** on each card where `card.translation_status === 'pending'` (`v-else-if` branch showing "Translating…"). Plain text/CSS only — never `v-html`.
  - [x] Disappears automatically when the card flips to `done` via Task 5's reactive store update. Added `.pendingBadge` CSS module class consistent with existing styling.

- [x] **Task 7 — Wire opportunistic re-arm + document trade-offs (AC: 9)** [DD §4.7 "flush opportunistically … whenever a new operation is enqueued"]
  - [x] In `background.ts`, `cardsRepo.watch(…)` registered synchronously inside `defineBackground` so that when a **new pending card** appears (content-script save), the worker reacts immediately. **Review upgrade:** instead of only `ensureAlarm()` (which fires after up to 1 min), the watch and the startup check now run an immediate `runPass()` when pending work exists, so a translation fills in promptly; the alarm is cleared when pending drops to zero.
  - [x] Added `docs/mvp/considerations.md` entries: **T-33** (cross-context `local:cards` write race — accepted narrow window; targeted `update(id,…)` minimizes it; real fix is Epic 3's single long-lived store per T-29) and **T-34** (retry bookkeeping kept in a separate `local:translation-retry` item, not on `StoredCard`; attempt cap leaves card `pending` indefinitely after exhaustion — T-34).

- [x] **Task 8 — Tests & manual verification (AC: all)** [DD-11, A-08, T-28]
  - [x] **Unit tests (mock all seams — no real network/storage/clock):**
    - `retry-pending.test.ts` (16 tests): due vs not-due (respects `nextAttemptAt`), success → `updateCard` called with `done` + retry-state entry cleared, failure → attempts incremented + `nextAttemptAt` advanced by backoff, attempt-cap reached → card skipped (no `requestTranslation` call), **null `translation_lang` skipped** (AC 7, no call), pass FOLLOWS storage between passes — pass 2 over an emptied store makes no call and reconciles the stale entry (AC 5, strengthened in review), retry-state reconciled (entry for a no-longer-pending id is dropped, AC 10), `pendingRemaining` returned correctly for alarm cadence (AC 9); **non-retryable failure** (`validation_failed`) parks the card at the cap and is skipped next pass (review P3); **a thrown `updateCard` on one card does not abort the pass** or lose other cards' bookkeeping (review P1).
    - `backoff()` tests (4 tests): exponential + cap.
    - `cards-repository` `update` (3 tests): patches matching id, no-op on absent id, serialized through the write-chain.
    - `cards-repository` `watch` (2 tests): callback fires on write, unwatch stops callbacks.
  - [x] **Manual-only (DD-11 — live DOM / cross-context worker) — DONE (Lev, 2026-06-23), passed:** loaded the extension; saved a phrase while the backend was **down** → card saved `pending` with the "Translating…" indicator (AC 1, 6); brought the backend **up** → indicator disappeared and the translation appeared **without reload** (AC 3, 6), in the save-time language (AC 2); a fresh save with the backend up translated promptly (review: immediate `runPass`); backoff after reconnect observed ~3–4 min on an already-retried card — confirmed intended (AC 4), accepted (Decision 1). Required a temporary native-language mock (no picker pre-2.4), since reverted. See Completion Notes.
  - [x] **Verification gate:** `pnpm --filter extension typecheck` → ✅ | extension tests → ✅ 100 passed (97 + 3 added in review) | backend tests → ✅ 22 passed.

## Dev Notes

### MV3 lifecycle rules (get these wrong and AC 5 fails silently)
- **The service worker is event-driven and gets killed when idle.** There is **no** long-lived in-memory timer, queue, or counter you can trust across wake-ups (A-09, DD §4.7). Everything the retry needs — the list of pending cards and the backoff bookkeeping — lives in `chrome.storage.local` and is **re-read on every pass**. The alarm is the heartbeat that revives the worker.
- **Register listeners synchronously inside `defineBackground`'s main function** (confirmed via WXT docs: the main fn "CANNOT BE ASYNC", and MV3 requires listeners attached at the top of the worker so a revived worker re-binds them). So `browser.alarms.onAlarm.addListener(...)`, `browser.runtime.onMessage.addListener(...)` (already there), and `storage.watch('local:cards', ...)` are all registered synchronously at the top of the main body; the *async* work happens inside the handlers.
- **`chrome.alarms` period:** use `periodInMinutes: 1`. Chrome MV3 clamps periods below 1 min in stable builds and Firefox's minimum is also ~1 min, so sub-minute is not portable. `create()` with the same alarm name replaces the prior alarm — safe to call repeatedly from `ensureAlarm()`.

### The cross-context write race (AC 8 — the #1 disaster to prevent)
`cards-repository.ts` serializes writes through a module-level `writeChain` (T-29). **That chain only exists within one JS context.** The background service worker and the content script are **separate contexts**: each imports its own copy of `cards-repository.ts` with its own `writeChain`. So the worker filling in a translation and the content script saving/deleting a card can interleave on the single shared `local:cards` item.

The realistic failure: worker reads `[A(pending), B]`, spends ~1 s on the network, meanwhile the user saves `C` (content script writes `[C, A, B]`), then the worker writes back the array it computed from its stale read → `C` is dropped.

**Mitigation (required):** never write back the whole array you read *before* the network call. Translate first, then for each success call `cards-repository.update(id, patch)`, which does a **fresh** read-modify-write at write time and patches only that id, preserving every other card currently on disk. This shrinks the lost-update window from "the whole network round-trip" to "the few ms of one read-modify-write." A residual cross-context race still exists (no `chrome.storage` compare-and-swap primitive); accept and document it (T-33). The real fix — a single long-lived store shared across contexts — is explicitly deferred to Epic 3 (T-29, T-14, T-26).

### What Story 2.2 already did (do NOT rebuild — verify & extend)
- **AC 1 is largely already satisfied.** `content/App.vue` `onSave()` builds the snapshot from `translationState` at save time: on a failed/in-flight translation it persists `translation_status: 'pending'`, `translation_lang: settingsStore.nativeLanguage`. So a 503 already yields a `pending` card with the save-time language. 2.3's job is to **confirm/test** this path and add the **retry**, not re-implement Save. (See `App.vue:131-155`, `stores/phrases.ts:39-44`.)
- **`requestTranslation(deps, req)`** (`lib/translation/request-translation.ts`) is the pure, injectable background fetch. **Reuse it as-is** in the retry pass — it already maps 200/400/503/network to `{ ok, translation } | { ok:false, code }`. Do not write a second fetch path.
- **`background.ts`** already has the `onMessage` translate route. Add alarms + `storage.watch` **alongside** it inside the same `defineBackground` main fn; keep the existing `return true` comment/behavior (it's load-bearing for the content↔background round-trip — see the file's header comment).
- **`StoredCard`** already carries `translation` / `translation_status` (`'pending'|'done'`) / `translation_lang` (`card.ts`). The retry fills these; it adds **no** new field to this type (bookkeeping goes in the separate item — Task 3).
- **Sidebar** already renders `card.translation` as plain text and shows nothing for a pending card; add the pending **badge** branch (Task 6).

### The 2.3 ↔ 2.4 seam (null `translation_lang`)
A card saved while **no** native language is configured (Story 2.2 AC 8: no request sent, card saved `pending` with `translation_lang: null`) cannot be retried — there is no target language. The retry pass **skips** these (AC 7). Story 2.4 (the first-run prompt + picker) is what prevents the null case going forward; 2.3 must not crash or busy-loop on it. Do not build any picker/prompt here.

### Architecture compliance (the contract)
- **Network + retry live in the background worker, full stop** (DD §4.1, §4.6, §4.7, §8, T-26). The content script never fetches and never runs the retry loop. The content script's only new role is *reacting* to storage changes for the live UI (Task 5) — a local read, not network.
- **Repository abstraction** (DD §4.5): all `local:cards` and `local:translation-retry` access goes through a repository module that is the only importer of `wxt/storage` for that item. The store/UI/worker never touch `wxt/storage` directly.
- **`translation_lang` is fixed at capture** (DD §4.6): the retry uses the card's stored lang, never the current setting — so a card dispatched before a language change is filled in the language the user expected at save time. This is AC 2 verbatim and a hard requirement.
- **Local-first, non-blocking, no data loss** (NFR6-9, DD §4.9): a persistent outage must not hammer the endpoint (backoff, AC 4) and must never lose a `pending` card or block capture. `/translate` is paid — the cap matters.
- **XSS** (NFR15): translation + pending badge render with `{{ }}` / static text only, never `v-html`.

### Library / framework specifics (use what's installed; do not bump)
- **WXT `^0.19`** — `browser.alarms` is the WXT cross-browser global (use `browser`, not raw `chrome`). `storage.watch(key, cb)` and a defined item's `.watch(cb)` both return an **unwatch** function (confirmed via WXT docs). Listeners go inside `defineBackground`'s (sync) main fn. `'alarms'` permission required in the manifest.
- **Vue `^3.5` + Pinia `^2.3`** — store stays Composition-API; the watch callback assigns `cards.value`; `byNewest` re-sorts reactively. CSS Modules in the shadow root (DD-07). Reka UI not needed here.
- **Zod 4 Mini** via `@say-again/shared` — only reached transitively through `requestTranslation`'s existing `safeParse`; add no `zod` dep to the extension.
- **No new runtime deps.** `chrome.alarms`/`storage.watch` are platform/WXT built-ins. **TypeScript `^5.5`, strict, ESM. Vitest `^2.0`.**

### Testing standards (A-08, DD-11, T-28)
- **Unit-test the pure seams**: the retry pass (injected `getPendingCards`/`requestTranslation`/`updateCard`/`getRetryState`/`setRetryState`/`now`), the `backoff()` function, and `cards-repository.update`. Mirror Story 2.1/2.2's injected-collaborators discipline (mock `fetch`/storage, never a real round-trip). Target ~70% on these (stores + pure logic).
- **Manual-only**: the live `chrome.alarms` revival, the cross-context `storage.watch` fill-in on the real YouTube page, and the worker-termination resume — these need the real browser/worker lifecycle (DD-11). Cover them in the Task 8 manual checklist.

### Project Structure Notes
Proposed new/changed files (consistent with the existing layout):
```
packages/extension/
  wxt.config.ts                                  — add 'alarms' permission
  src/
    entrypoints/background.ts                    — alarms onAlarm + ensureAlarm/clearAlarm + storage.watch(local:cards) → retry pass
    lib/translation/retry-pending.ts (+ .test.ts) — pure runRetryPass(deps) + backoff()
    lib/storage/translation-retry-repository.ts  — local:translation-retry item (attempts/nextAttemptAt by card id)
    lib/storage/cards-repository.ts (+ .test.ts) — add update(id, patch) + watch(cb)
    stores/phrases.ts                            — action to set cards from a provided array (for the watch callback)
    components/Sidebar.vue                        — pending indicator badge (translation_status === 'pending')
    entrypoints/content/App.vue                  — subscribe cards-repository.watch in onMounted; unwatch in onUnmounted
docs/mvp/considerations.md                       — T-33 (cross-context race), T-34 (retry bookkeeping item / attempt cap)
```
Variances from DD: none structural. The retry-bookkeeping item is an implementation detail of DD §4.7's "pending cards live in `chrome.storage.local`, … revived worker rebuilds its work from storage." Record any cadence/backoff constants and the cross-context-race decision in Completion Notes / `considerations.md`.

### This story IS NOT (explicit out-of-scope — defer, don't build)
- **No native-language picker UI, no searchable autocomplete, no first-run prompt** — Story 2.4. (2.3 only *reads* `translation_lang`; it skips null-lang cards.)
- **No SyncEngine / outbox / MergeService / `POST /cards` / `GET /cards` / auth / `/profile`** — Epic 3. *Design the alarm so Epic 3's outbox flush can later share the same `chrome.alarms` wake-up* (A-09 says the one alarm flushes the outbox **and** retries translations), but build only the translation retry now.
- **No per-IP rate limiting / quotas on `/translate`** — T-17 deferred (the client-side backoff is the only throttle this story adds).
- **No re-translation of already-`done` cards** when the native language changes (DD §4.6) — the retry only touches `pending` cards.
- **No distinct "permanently failed" card state** — after the attempt cap a card stays `pending` (T-34). No new status value.
- **No backend changes** — the backend is the Story 2.1 `/translate`, untouched. Keep backend tests green.

## References
- [Source: _bmad-output/planning-artifacts/epics.md#Story 2.3] — ACs (verbatim above) and Epic 2 scope (FR15, FR16).
- [Source: _bmad-output/planning-artifacts/epics.md#Story 2.4] — what is deferred (native-language picker + first-run prompt).
- [Source: docs/mvp/dd.md#4.6 Translation client] — retry on `chrome.alarms` wake-up + reconnect; per-card stored `translation_lang`; flip to `done` updating the sidebar; key never in client.
- [Source: docs/mvp/dd.md#4.7 Sync and merge → Background wake-ups (MV3 lifecycle)] — `chrome.alarms` ~1 min while pending / slow heartbeat idle; rebuild work from `chrome.storage.local`; one alarm flushes outbox + retries translations.
- [Source: docs/mvp/dd.md#4.9 Error handling → Retry with backoff] — exponential backoff with a capped number of attempts; retries resume on reconnect; `translation_unavailable` → save pending + queue retry.
- [Source: _bmad-output/planning-artifacts/epics.md#A-09] — `chrome.alarms` periodic wake-ups; MV3 means no long-lived in-memory timers.
- [Source: _bmad-output/planning-artifacts/epics.md#UX-DR10 / UX-DR1] — pending indicator badge on `pending` cards; disappears when filled.
- [Source: packages/extension/src/entrypoints/background.ts] — existing `onMessage` translate route + the `return true` constraint comment to preserve.
- [Source: packages/extension/src/lib/translation/request-translation.ts] — reuse this fetch fn in the retry pass (200/400/503/network mapping).
- [Source: packages/extension/src/lib/storage/cards-repository.ts] — `writeChain` serialization (per-context); extend with `update`/`watch`; T-29 context.
- [Source: packages/extension/src/lib/storage/card.ts] — `StoredCard` shape; do NOT add bookkeeping fields here (cloud-upload contract).
- [Source: packages/extension/src/lib/storage/settings-repository.ts] — the `storage.defineItem({ version, migrations })` pattern to mirror for the new retry item.
- [Source: packages/extension/src/stores/phrases.ts] — `hydrate()`/`save()`/`remove()`; add the set-cards action for the watch callback.
- [Source: packages/extension/src/entrypoints/content/App.vue] — `onMounted`/`onUnmounted` listener-cleanup discipline; subscribe/unwatch the cards watcher here; `onSave` already persists `pending` (AC 1).
- [Source: packages/extension/src/components/Sidebar.vue] — `card.translation` render; add the `translation_status === 'pending'` badge.
- [Source: docs/mvp/considerations.md#T-29] — per-navigation store re-hydrate + per-context write-chain; the live-store/`storage.watch` reconciliation this story partially introduces; Epic 3 owns the full persistent-store fix.
- [Source: docs/mvp/considerations.md#T-26] — local card reads/writes go direct via the repository (no broker); networked work stays in the background worker.
- [Source: docs/mvp/considerations.md#T-17 / T-30] — `/translate` abuse bounded by input cap + cache + vendor spend cap; backoff is the client's contribution.
- [Source: _bmad-output/implementation-artifacts/2-2-translation-on-phrase-card.md] — the save-time snapshot, the `error→pending` persistence this story retries, and the deferred `translation_lang`-vs-live-setting note (resolved here by using the card's stored lang).

## Previous Story Intelligence (Story 2.2 carry-forward)
- **Branch-per-story.** This story is on `story/2-3-pending-translation-and-auto-retry` (off `mvp-code-qa`). Keep the story doc + sprint-status change + code on this branch; merge to `mvp-code-qa` only when code-review closes (that merge marks the story `done`). **Do not commit/push unless Lev explicitly asks.** (Epic-1 retro item 1; memory.)
- **Inject collaborators for determinism** (Epic 1 + 2.1 + 2.2): `requestTranslation` injects `fetch`+`baseUrl`; `buildCard` injects `now`. Do the same for the retry pass — inject storage/network/clock so it tests without any of them. This is the established house pattern; reviewers expect it.
- **The `shared/` build trap:** if you touch `packages/shared/src/`, re-run `pnpm --filter shared build` or downstream typecheck resolves stale `dist/`. (This story likely touches no shared code — verify.)
- **Story 2.2 deferred two items into 2.3's territory:** the `error → pending` persistence on a failed translation (AC 7 of 2.2, "exactly what 2.3 retries") and the sidebar pending **indicator** (2.2 explicitly left `null`/pending showing nothing "for now — Story 2.3"). Both are now in scope (Tasks 6, and the retry that consumes the pending card).
- **WXT env / host_permissions** (T-31/T-32): `BACKEND_URL` + `host_permissions` for `http://localhost:3000/*` already exist; the retry's fetch reuses them. No new origin needed.

## Latest tech notes
- **WXT `storage.watch(key, cb)` / item `.watch(cb)`** → returns an **unwatch** function; call it on teardown. Fires in every context that has the watcher registered, including across the background↔content boundary (that is what powers the live sidebar fill-in). Keep the watcher registration inside the repository (DD §4.5) and the subscribe/unsubscribe in the Vue lifecycle.
- **`browser.alarms`** (MV3 service worker): register `onAlarm` synchronously inside `defineBackground`'s (non-async) main fn so a revived worker re-binds it; `create(name, { periodInMinutes: 1 })` (sub-minute not portable); same-name create replaces. Needs the `'alarms'` manifest permission.
- **MV3 worker revival:** the worker may be torn down between alarms — never assume module-level state persists. Read pending cards + retry-state from storage on every pass (AC 5).

## Dev Agent Record

### Agent Model Used

claude-sonnet-4-6

### Debug Log References

No blockers encountered. All tasks implemented in a single pass.

### Completion Notes List

- **AC 1** confirmed: `App.vue:onSave` already persists `pending` + `translation_lang` from Story 2.2; no changes needed to the save path.
- **AC 2** satisfied by `retry-pending.ts`: each pending card's stored `translation_lang` is used for the retry request, never the current live setting.
- **AC 3 + AC 6** satisfied end-to-end: background worker calls `cardsRepo.update(id, { translation, translation_status: 'done' })` → WXT `cardsItem.watch` fires in the content-script context → `phrasesStore.setCards()` updates `cards.value` → Vue re-renders Sidebar reactively, "Translating…" badge disappears. No reload needed.
- **AC 4** implemented: exponential backoff `min(60_000 × 2^(attempts-1), 3_600_000)` with `MAX_ATTEMPTS = 6`. After cap, card stays `pending` indefinitely (T-34 trade-off).
- **AC 5** satisfied: MV3 lifecycle handled — `browser.alarms.onAlarm.addListener` and `cardsRepo.watch` registered synchronously inside `defineBackground`. On startup the worker re-arms the alarm if storage has pending cards. `runRetryPass` reads `getPendingCards()` on every invocation (no in-memory queue).
- **AC 7** satisfied: `translation_lang === null` cards are silently skipped in the retry loop; no error thrown.
- **AC 8** satisfied: `cardsRepo.update(id, patch)` performs a fresh read-modify-write *after* the network call, minimising the cross-context lost-update window (documented as T-33).
- **AC 9** satisfied: `runRetryPass` returns `pendingRemaining`; `background.ts` calls `clearAlarm()` when 0 and `ensureAlarm()` when > 0. The `cardsRepo.watch` fires `clearAlarm/ensureAlarm` opportunistically when card list changes.
- **AC 10** satisfied: at the start of each pass, retry-state entries whose card id is not in the current `pending` set are dropped. After a successful fill-in, `delete nextState[card.id]` removes the entry immediately.
- **Manual verification — DONE (Lev, 2026-06-23), passed.** Verified live in Chrome with the local backend: save while backend **down** → card persists `pending` with the "Translating…" badge (AC 1, 6); bring backend **up** → translation fills in live **without reload** (AC 3, 6) in the stored language (AC 2); a fresh save with the backend up translates promptly (review: `watch`→immediate `runPass`). Backoff after reconnect observed at ~3–4 min on a card that had already failed several attempts — confirmed as the intended exponential backoff (AC 4), accepted as-is (Decision 1, deferred). Duplicate-card spam on the `pending` path fixed by closing the popover on save (review). Verification required a temporary native-language mock (no picker until Story 2.4) — mock since reverted.
- **Cross-context write race (T-33):** confirmed that `runRetryPass` translates first, then calls `update(id, patch)` — never overwrites a pre-fetch snapshot.
- **No new runtime dependencies** introduced; `chrome.alarms` and `storage.watch` are WXT/platform built-ins.
- **No shared/ package touched** — downstream typecheck resolves current `dist/` with no rebuild needed.
- **Verification scaffolding removed (Lev, 2026-06-23):** all debug `console.log` tracing in `background.ts`/`App.vue` and the temporary native-language mock (`stores/settings.ts` hydrate + its test) were stripped after manual verification passed. The real review fixes (P1–P4, popover-close on save, watch→immediate `runPass`) are kept.

### File List

- `packages/extension/wxt.config.ts` — added `'alarms'` permission
- `packages/extension/src/entrypoints/background.ts` — alarm lifecycle (`TRANSLATION_RETRY_ALARM`, `ensureAlarm`, `clearAlarm`, `runPass`), `onAlarm` listener; per-pass alarm clear/ensure on `pendingRemaining`. **Review:** `cardsRepo.watch` and the startup check now run an immediate `runPass()` when pending work exists (prompt fill-in / prompt resume after revival, instead of waiting up to a full alarm period) — supersedes the original watch→`ensureAlarm`-only design in Task 7.
- `packages/extension/src/lib/translation/retry-pending.ts` — new: `runRetryPass(deps)`, `backoff()`, constants. **Review:** per-card `try/catch` so one storage-write failure can't abort the whole pass and lose other cards' bookkeeping (P1); `NON_RETRYABLE_CODES` parks 400-class failures (`validation_failed`, etc.) at the attempt cap instead of burning the backoff budget (P3).
- `packages/extension/src/lib/translation/retry-pending.test.ts` — new: 20 unit tests (incl. review-added P1 per-card error isolation, P3 non-retryable parking, and a strengthened AC-5 "queue follows storage" test).
- `packages/extension/src/lib/storage/translation-retry-repository.ts` — new: `local:translation-retry` item, `getRetryState`, `setRetryState`
- `packages/extension/src/lib/storage/cards-repository.ts` — added `update(id, patch)` and `watch(cb)`
- `packages/extension/src/lib/storage/cards-repository.test.ts` — extended: `update` (3 tests) + `watch` (2 tests). **Review:** added a fidelity note that the mock fires watch callbacks synchronously vs real-async WXT.
- `packages/extension/src/stores/phrases.ts` — added `setCards(newCards)` action; `save()` dedups against a card the watch may have already prepended
- `packages/extension/src/entrypoints/content/App.vue` — `cardsRepo.watch` subscription in `onMounted`, unwatch in `onUnmounted`. **Review:** `onSave` now calls `clearSelection()` after a successful save so the phrase-card popover closes — including the `pending` path — preventing duplicate-card spam.
- `packages/extension/src/components/Sidebar.vue` — `v-else-if` pending badge ("Translating…"), `.pendingBadge` CSS module class
- `docs/mvp/considerations.md` — T-33 (cross-context write race) and T-34 (retry bookkeeping / attempt cap)
- `packages/backend/package.json` — `dev` script gains `--env-file=.env` (dev-only ergonomics for running the backend during Story 2.3 manual `/translate` testing; no backend runtime/test change). Added retroactively per code-review Decision (Lev, 2026-06-23) since the original story scope said "No backend changes".

## Change Log

- Story 2.3 implemented: background retry subsystem with `chrome.alarms`, `translation-retry-repository`, targeted `cards-repository.update`, `storage.watch`-based live sidebar, pending badge (Date: 2026-06-22)
- Code review + manual verification (Date: 2026-06-23): applied review patches P1 (per-card error isolation), P2 (immediate `runPass` on revival), P3 (non-retryable failures parked at cap), P4 (test fidelity/counts); fixed duplicate-card spam by closing the phrase-card popover on save; upgraded the opportunistic `cardsRepo.watch` re-arm to an immediate retry pass for prompt fill-in. Manual verification passed (translation fill-in, pending badge, backoff, no-reload). Removed verification scaffolding (debug logs + temporary native-language mock). Decisions: backoff cadence and the cross-context store race accepted/deferred (T-33/T-34, T-29); backend `dev` `--env-file=.env` kept + documented.

## Review Findings

> Code review 2026-06-23 (adversarial: Blind Hunter + Edge Case Hunter + Acceptance Auditor, Opus 4.8). All 10 ACs verified SATISFIED in code; findings below are robustness/efficiency/scope concerns. Riskiest cross-context behavior (live fill-in, MV3 revival) remains manual-verification-only.

### Decision-needed

_All resolved (Lev, 2026-06-23):_
- Alarm cadence during backoff → **deferred** (see Defer).
- Backend `package.json` `--env-file=.env` dev-script edit → **kept + documented** (added to File List; intentional dev ergonomics for manual `/translate` testing, no runtime/test impact).
- `setCards` vs. local optimistic mutations → **deferred** under T-29/T-33 (see Defer).

### Patch

- [x] [Review][Patch] Retry pass aborts before persisting bookkeeping if a per-card write throws — **FIXED**: wrapped the per-card body in try/catch so a thrown `updateCard` (e.g. storage quota) logs and continues; `setRetryState` still runs for every other card. Test added (P1). [retry-pending.ts:64-93]
- [x] [Review][Patch] No immediate retry pass on worker startup/revival — **FIXED**: startup now calls `runPass()` (not just `ensureAlarm()`) when pending work exists, so a revived worker retries immediately instead of waiting up to a full alarm period. [background.ts:93-103]
- [x] [Review][Patch] Non-retryable failures treated as transient — **FIXED**: added `NON_RETRYABLE_CODES` (`validation_failed`/`unauthenticated`/`not_found`/`limit_reached`); such a failure parks the card at the cap (skipped on future passes, alarm can quiesce) instead of burning all 6 backoff attempts. An unsupported `translation_lang` surfaces as `validation_failed` downstream, so the `as SupportedLanguageCode` cast's bad path is now bounded. No new status (T-34). Tests added (P3). [retry-pending.ts:15-29, 78-86]
- [x] [Review][Patch] Test-fidelity & doc counts — **FIXED**: the original "17 tests" count was actually correct (Auditor miscounted as 15); corrected the "backoff() tests (3)"→4 line and updated totals (extension 97→100). Rewrote the tautological "AC 5 rebuild" test to prove the queue FOLLOWS storage between passes (pass 2 over an emptied store makes no call + reconciles). Added a fidelity note to the `cards-repository` watch mock (fires synchronously vs real-async WXT). [retry-pending.test.ts, cards-repository.test.ts]

### Defer

- [x] [Review][Defer] Alarm cadence during backoff — `pendingRemaining` counts not-yet-due cards (`attempts < MAX_ATTEMPTS`, ignoring `nextAttemptAt`), so the 1-min alarm keeps waking the worker every minute for up to a 1 h backoff with nothing due. No endpoint hammering (the `nextAttemptAt > now` guard holds → AC 4 safe). [retry-pending.ts:931-936, background.ts:373-377] — deferred (Lev, 2026-06-23): harmless inefficiency only — the server is never hit and no money is spent; not worth complicating the MV3 worker for a few wasted CPU wake-ups in the MVP. Real fix (dynamic alarm timing / slow heartbeat) revisit only if battery/CPU wake cost becomes material.
- [x] [Review][Defer] Live `setCards` full-snapshot replace vs. local optimistic mutations — the content script now has two writers to `cards.value`: local optimistic `save`/`remove` and the new `cardsRepo.watch → setCards(fullSnapshot)`. Narrow windows allow a just-deleted card to flicker back, a timing-fragile `save()` dedup guard (correct under the synchronous test mock, inverted in real async WXT), a hydrate-vs-watch race, and a `FREE_CARD_LIMIT` pre-check against a concurrently-replaced array. [phrases.ts:40-61, content/App.vue:443-447] — deferred (Lev, 2026-06-23) under T-29/T-33: this is the per-context-store split already scheduled for Epic 3's single shared store; windows are sub-second and converge (disk is authoritative). Cheap partial hardening (subscribe the watch only after `hydrate()` resolves) noted for whoever does the Epic 3 store work.
- [x] [Review][Defer] Capped card shows "Translating…" indefinitely after the alarm is cleared — once all pending cards hit `MAX_ATTEMPTS`, `pendingRemaining=0` clears the alarm but the badge still reads "Translating…" though no retry is running. Acknowledged as T-34 (no distinct "failed" state). [Sidebar.vue, retry-pending.ts] — deferred, accepted trade-off (T-34)
- [x] [Review][Defer] Residual cross-context `local:cards` write race — non-atomic two-context writes; mitigated by targeted `update(id,…)` after the network call. [cards-repository.ts] — deferred, pre-existing/accepted (T-33; real fix is Epic 3's single shared store, T-29)
- [x] [Review][Defer] Manual-verification checklist unchecked — the riskiest ACs (3/5/6/8: live fill-in, MV3 worker revival, cross-context race) have no automated coverage by design (DD-11) and must be run in the real browser before final sign-off. [Task 8 manual sub-task] — deferred, manual verification pending
