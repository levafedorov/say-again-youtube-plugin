---
baseline_commit: b531f9b
---

# Story 1.4: Save Phrase to Local Storage

Status: review

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As a language learner,
I want to press Save on the phrase card so the phrase is stored in local browser storage with its source video, exact timestamp, and save date,
so that my phrase collection persists across page reloads and browser restarts.

## Acceptance Criteria

1. **Given** the phrase card is showing, **When** I press Save, **Then** the phrase is written to `chrome.storage.local`; the save confirmation is shown only **after** the write completes successfully, never before. (NFR7)

2. **Given** a phrase is saved, **Then** the stored record contains: `id` (client-generated UUID), `phrase_text` (plain text), `platform` (`"youtube"`), `video_id`, `video_title`, `video_url`, `timestamp_seconds`, `created_at` (client-set save time), `translation` (`null`), `translation_status` (`"pending"`), `translation_lang` (`null`).

3. **Given** `chrome.storage.local` contains any card data, **Then** the payload carries a `schema_version` integer; on access the current build version is compared to the stored version and any pending ordered idempotent migration steps (vN → vN+1) run **before** the Pinia store reads the data.

4. **Given** the browser is restarted or YouTube is reloaded, **When** the extension initializes, **Then** all previously saved phrases are loaded from `chrome.storage.local` into the Phrases Pinia store with no data loss.

5. **Given** phrase text or video title is displayed anywhere in the UI, **Then** it is rendered as plain text only, never injected as HTML, preventing XSS into the YouTube page. (NFR15)

## Tasks / Subtasks

- [x] **Task 1: Add the `storage` permission to the manifest** (AC: 1) — **blocking; without it every `chrome.storage.local` call throws**
  - [x] In `packages/extension/wxt.config.ts`, add `permissions: ['storage']` to the `manifest` block (alongside the existing `host_permissions`). WXT's storage API and `chrome.storage.local` are unavailable without it — this is the first thing to do and the first thing to verify in the build. (Verified: built `manifest.json` carries `"permissions":["storage"]`.)

- [x] **Task 2: Define the stored-card type and the cards repository** (AC: 1, 2, 3) — DD §4.5, §6, A-12
  - [x] Create `packages/extension/src/lib/storage/card.ts` exporting the `StoredCard` interface with EXACTLY these fields and types (snake_case, matching DD §6 / the `cards` table so the Epic 3 cloud upload maps 1:1 with no rename):
    ```ts
    export type TranslationStatus = 'pending' | 'done'
    export interface StoredCard {
      id: string                       // crypto.randomUUID()
      phrase_text: string              // plain text, exact selection
      platform: 'youtube'             // VideoInfo.platform for MVP
      video_id: string
      video_title: string
      video_url: string
      timestamp_seconds: number        // SelectedPhrase.timestamp (already in seconds)
      created_at: string               // ISO 8601 UTC, e.g. new Date().toISOString()
      translation: string | null       // null this story (Epic 2 fills it)
      translation_status: TranslationStatus  // 'pending' this story
      translation_lang: string | null  // null this story (Epic 2 sets it)
    }
    export const CARDS_SCHEMA_VERSION = 1
    ```
  - [x] Create `packages/extension/src/lib/storage/cards-repository.ts` using **WXT's `storage.defineItem`** (import `{ storage } from 'wxt/storage'`) — do **not** hand-roll `chrome.storage.local` get/set or a custom migration runner; WXT's `version` + `migrations` IS the schema-versioning mechanism A-12 / DD §4.5 call for, and it runs migrations automatically on first access (see Dev Notes "Schema versioning"):
    ```ts
    const cardsItem = storage.defineItem<StoredCard[]>('local:cards', {
      fallback: [],
      version: CARDS_SCHEMA_VERSION,   // 1 — baseline; no migrations yet
      migrations: {
        // v1 is the initial shape — no migration steps yet.
        // Future shape changes add: 2: (old: StoredCardV1[]) => StoredCardV2[], etc.
      },
    })
    ```
  - [x] Export a thin async repository API over that item — `getAll(): Promise<StoredCard[]>` (→ `cardsItem.getValue()`) and `add(card: StoredCard): Promise<void>` (read-modify-write: `const cards = await cardsItem.getValue(); await cardsItem.setValue([card, ...cards])`). **Prepend** the new card (newest-first) so reverse-chronological order (Story 1.5) is the natural read order. Keep the repository the ONLY module that imports `wxt/storage` for cards — the store and UI never touch `storage` directly (DD §4.5 repository abstraction).
  - [x] Do **not** enforce the 100-card limit here — that pre-check is **Story 1.7**. `add` always writes this story.

- [x] **Task 3: Build the card factory (pure, unit-tested)** (AC: 2, 5)
  - [x] In `packages/extension/src/lib/storage/card.ts` add a pure factory `buildCard(phrase: SelectedPhrase, info: VideoInfo, now: Date): StoredCard` that assembles the record: `id: crypto.randomUUID()`, `phrase_text: phrase.text`, `platform: 'youtube'`, `video_id/video_title/video_url` from `info`, `timestamp_seconds: phrase.timestamp`, `created_at: now.toISOString()`, `translation: null`, `translation_status: 'pending'`, `translation_lang: null`. Take `now` as a parameter (not `new Date()` inside) so it is deterministically testable.
  - [x] `SelectedPhrase` is imported from `../capture/use-subtitle-capture`; `VideoInfo` from `../adapters/video-player-adapter`. `phrase.text` is already trimmed plain text from capture (Story 1.2) — pass it through verbatim; do **not** sanitize/escape here (XSS is prevented at render time by Vue interpolation — AC 5, see Dev Notes).

- [x] **Task 4: Phrases Pinia store** (AC: 4) — DD §4.4
  - [x] Create `packages/extension/src/stores/phrases.ts` — a Pinia store (`defineStore('phrases', ...)`) holding `cards: StoredCard[]` in memory and reading/writing **through the repository** (DD §4.4: "reads/writes through the storage repository").
  - [x] Expose: `hydrate()` — `cards.value = await repo.getAll()` (called once on mount, AC 4); and `save(phrase, info)` — builds the card via `buildCard(...)`, `await repo.add(card)`, then prepends it to in-memory `cards` so the UI reflects it without a re-read. **Await the repository write before returning** — the caller's confirmation depends on it (AC 1 / NFR7).
  - [x] Keep the store testable: import the repository module and mock it in tests (or accept the repo functions via a small indirection). Prefer importing the repo module and using `vi.mock` in the test (see Task 6).

- [x] **Task 5: Wire `onSave` + hydrate + interim Save feedback in `App.vue`** (AC: 1, 4, 5)
  - [x] In `packages/extension/src/entrypoints/content/App.vue`, replace the `onSave()` stub (currently `// Stub — wired in Story 1.4`). On Save: guard `if (!selectedPhrase.value) return`; call `await phrasesStore.save(selectedPhrase.value, adapter.getCurrentVideoInfo())`; **only after the awaited write resolves** set a brief non-blocking `saved` confirmation (AC 1 / NFR7 — never show it optimistically before the await).
  - [x] On a write rejection (wrap in `try/catch`), show a brief non-blocking error message instead and keep the card open so the user can retry — mirror the existing `replayError` interim pattern exactly (a `ref` + ~3 s auto-hide timer cleared on unmount and on new card selection via the existing `watch(selectedPhrase)`). Reuse/adapt the `.degraded` style block already in this file; keep `pointer-events: none` on the message. Like the replay error, this feedback is **interim** — its final home is the sidebar (Story 1.5, DD §4.9); add a code comment noting the relocation (matching the 1.2 / 1.3 precedent).
  - [x] **Keep the card open after Save** (do not auto-dismiss) — consistent with the Story 1.3 "card stays open" decision; the user dismisses via Esc / outside-click / "×". Record this as the deliberate call (see Dev Notes "Save UX decision").
  - [x] Instantiate the store with the Pinia already provided by `content/index.ts` (`const phrasesStore = usePhrasesStore()` inside `<script setup>`), and call `phrasesStore.hydrate()` from the existing `onMounted` (AC 4). The Vue app re-mounts per `/watch` SPA navigation (Story 1.1), so this re-hydrates per video — that is fine and intended.
  - [x] Do **not** block, `alert()`, or use any modal (NFR6, NFR9).

- [x] **Task 6: Unit tests (Vitest)** (AC: 2, 4) — DD-11 (~70% for stores + pure logic)
  - [x] `packages/extension/src/lib/storage/card.test.ts` — test `buildCard`: asserts the full record shape, exact default values (`translation: null`, `translation_status: 'pending'`, `translation_lang: null`, `platform: 'youtube'`), `created_at === now.toISOString()`, `timestamp_seconds`/`phrase_text` pass-through, and that `id` is a non-empty string (mock `crypto.randomUUID` if needed; it exists in Node 24).
  - [x] `packages/extension/src/stores/phrases.test.ts` — with `vi.mock` on the repository module and `setActivePinia(createPinia())`: `hydrate()` populates `cards` from `repo.getAll`; `save(...)` calls `repo.add` and prepends the new card to in-memory `cards` (newest-first). The storage-API-coupled `cards-repository.ts` itself is **not** unit-tested (chrome.storage is unavailable under `environment: 'node'`; it is exercised by Task 7 manual verification) — keep that module a thin pass-through so there is no logic to test there.
  - [x] `pnpm --filter extension test` must pass (the existing `timedtext` tests plus the new ones); `pnpm --filter extension typecheck` must be clean. Both gate CI. (Verified: 15/15 tests pass across 3 files; typecheck clean.)

- [x] **Task 7: Manual verification on YouTube** (AC: 1–5) — DD-11 *(performed by user Lev; all checks passed)*
  - [x] Build (`pnpm --filter extension build`), load unpacked in Chrome; on a `/watch` video with captions ON: select a phrase → card → press **Save** → brief "Saved" confirmation appears (and only after the write — not instantly on a slow disk). In DevTools → Application → Extension storage (or `chrome.storage.local.get(console.log)` in the extension service-worker console) confirm a `local:cards` entry with one record carrying every AC-2 field and correct values, plus WXT's schema-version metadata.
  - [x] Reload the page (and/or restart the browser) → the saved record is still present in storage (AC 4); selecting and saving a second phrase prepends it (newest-first). (The on-screen list itself is Story 1.5 — verify persistence via storage, not a rendered list.)
  - [x] SPA-navigate to a different `/watch` video, save a phrase from it → its `video_id`/`video_title`/`video_url` reflect the **new** video (`getCurrentVideoInfo()` re-reads the current URL/title).
  - [x] Save a phrase whose text contains HTML-ish characters (e.g. a caption with `<` `&` or quotes) → confirm it is stored verbatim and, where shown, rendered as literal text (AC 5) — no markup is interpreted. *(Verified with apostrophe/quote captions; the `<`/`&` verbatim-store case is additionally pinned by `card.test.ts`.)*

## Dev Notes

### What this story IS and IS NOT

**IS:** persisting a captured phrase to `chrome.storage.local` when the user presses **Save** — a versioned cards repository (WXT `storage.defineItem`), a Phrases Pinia store that hydrates on mount and writes through that repository, the exact `StoredCard` record shape (DD §6), the `storage` manifest permission, and a non-blocking interim "Saved"/error confirmation gated on the completed write (NFR7).

**IS NOT (deferred — do not implement):**
- **Sidebar / rendered card list / reverse-chronological display** — **Story 1.5**. This story writes to storage and keeps an in-memory list in the store, but renders **no list**. Verify persistence via storage inspection, not a visible list.
- **Delete** — **Story 1.5**.
- **100-card limit pre-check + remaining-count display** — **Story 1.7**. `save`/`add` always writes here; do not add any count gate.
- **Translation fetch / first-run language prompt / pending-retry** — **Epic 2**. The card is stored with `translation: null`, `translation_status: 'pending'`, `translation_lang: null` (AC 2) — those fields exist now but nothing fills or retries them this story.
- **Cloud sync / outbox / SyncEngine / MergeService / `POST /cards`** — **Epic 3**. No backend, no `shared/` change, no network. Local-only.
- **Settings persistence (hover-to-pause, native language)** — **Story 1.6 / Epic 2** (a separate `local:settings` item, not this one).
- **Background-worker brokering of storage** — out of scope (see "Where storage is accessed from" below); the content-script store accesses `chrome.storage.local` directly via the repository this story.

### Current state of the files you will touch — READ THESE FIRST

`packages/extension/wxt.config.ts` (Story 1.1):
- `manifest` has `name`, `description`, `host_permissions: ['*://*.youtube.com/*']`, `browser_specific_settings`. There is **no `permissions` array** — you add `permissions: ['storage']`. Without it `chrome.storage.local` throws and nothing in this story works.

`packages/extension/src/entrypoints/content/App.vue` (Story 1.2/1.3):
- `onSave()` is the stub you implement (`// Stub — wired in Story 1.4`). `onPlay()` is the precedent: it gates on `selectedPhrase.value`, calls the adapter, and on failure sets `replayError` + a 3 s auto-hide timer that is cleared on unmount and on new selection via `watch(selectedPhrase)`. **Mirror this pattern** for the Save confirmation/error — reuse `clearReplayError`'s timer discipline. `adapter` (a `YouTubePlayerAdapter`) is already constructed here; `adapter.getCurrentVideoInfo()` gives you `{ platform, videoId, videoTitle, videoUrl }`.
- The overlay wrapper is `pointer-events: none`, the card `pointer-events: auto`; the `.degraded` style block is the template for the interim message. Esc / outside-click dismiss are wired via `composedPath()` against the `say-again-ui` host — **do not regress them**; the Save button is inside the card, so its `composedPath` contains `say-again-ui` and won't trip outside-click dismiss (that is why the card can stay open after Save).

`packages/extension/src/entrypoints/content/index.ts` (Story 1.1):
- Already creates the Pinia instance in `onMount` (`const pinia = createPinia(); app.use(pinia)`). The store is therefore available inside `App.vue` via `usePhrasesStore()` — **do not create a second Pinia**.

`packages/extension/src/components/PhraseCard.vue` (Story 1.2):
- Already renders the Save button and `$emit('save')` and renders `phrase` via `{{ }}` interpolation (XSS-safe). **No change needed** to this component (the Story 1.4 stub comment was already removed in 1.3). Do not switch any text to `v-html`.

`packages/extension/src/lib/capture/use-subtitle-capture.ts` (Story 1.2):
- Source of the `SelectedPhrase` type (`{ text, timestamp, x, y }`) — `text` is the trimmed plain-text selection, `timestamp` is in **seconds** (already head-start-adjusted at capture; map it straight to `timestamp_seconds`). **Read-only this story.**

`packages/extension/src/lib/adapters/video-player-adapter.ts` / `youtube-player-adapter.ts` (Story 1.2):
- `VideoInfo = { platform, videoId, videoTitle, videoUrl }` and `getCurrentVideoInfo()` are already implemented (`platform: 'youtube'`, `videoId` from the `v` query param, title from the page, `videoUrl` rebuilt from the id). **Read-only this story** — just call `getCurrentVideoInfo()`.

(Note: `src/store/phrases.ts` in the pre-monorepo prototype used `sessionStorage` and a camelCase `Phrase` shape — that file was removed in the restructure. Do **not** revive it or its shape; this story's `StoredCard` is the snake_case DD §6 shape, and storage is `chrome.storage.local` via WXT, not `sessionStorage`.)

### Storage design (AC 1–4) — DD §4.5, §6, A-12

- **`chrome.storage.local` for everyone in MVP** (DD §4.5, `storage-strategy.md`, T-7) — well within quota for the 100-card cap. No IndexedDB (that is a target-stage concern).
- **Use WXT's `storage` API, not raw `chrome.storage.local`** — `storage.defineItem('local:cards', { fallback, version, migrations })`. This is a deliberate reuse decision: WXT's versioning/migration is exactly A-12's "ordered idempotent migrations (vN → vN+1)", so we do not hand-roll a migration runner. Keep all card storage behind `cards-repository.ts` (DD §4.5 repository abstraction) so the backend can change (→ cloud cache in Epic 3) without touching the store or UI.
- **Repository → store → UI layering** (DD §4.4/§4.5): UI (`App.vue`) calls the store; the store calls the repository; only the repository imports `wxt/storage`. Do not let `App.vue` or the store import `wxt/storage` directly.

### Schema versioning (AC 3) — how WXT satisfies "migrate before the store reads"

- AC 3 / A-12 / DD §4.5 require a `schema_version` integer in the payload and that pending migrations run **before** the Pinia store reads data. WXT's `defineItem({ version, migrations })` provides this: it persists the version as item metadata (the "`schema_version`" of AC 3) and runs the migration chain **lazily on first access** to the item. Because the store reads cards **only** through `repo.getAll()` → `cardsItem.getValue()`, any pending migration runs inside that call, i.e. before the store ever sees the data — satisfying the ordering requirement.
- This is a **deliberate, documented variance** from DD §4.5's literal wording ("the background worker compares it … on startup … before any store reads the data"). For MVP the migration is driven by first access (WXT) rather than by an explicit background-worker startup pass; the **guarantee** (migrate-before-read, ordered, idempotent) is identical, and it avoids a content-script-vs-background-worker race that an explicit startup pass would introduce. Record this in the Change Log and `considerations.md` (per the "document MVP trade-offs" practice). `version: 1` is the baseline this story — `migrations` is empty (there is no prior shape to migrate from); the first real migration appears when the card shape next changes.

### Where storage is accessed from — content-script direct access (MVP)

- DD §4.1 says the background worker "brokers `chrome.storage` access," but that line is motivated by **token/secret ownership** (NFR13 — auth tokens owned by the background worker, never in the page). Cards are **not** secret, and the content script's chrome.* APIs are isolated-world (not page JS), so writing cards directly from the content-script store does **not** violate NFR13/NFR15. For this local-only story the store accesses the repository directly from the content script — no `chrome.runtime` message round-trip. When Epic 3 adds the SyncEngine/MergeService and tokens, networked writes move into the background worker; local card reads/writes can stay direct. Note this interpretation in the Change Log.

### Save UX decision — card stays open, confirmation only after the write

- **NFR7 is the hard rule:** the confirmation must appear **only after** the local write resolves — never optimistically. Implement by `await`-ing `phrasesStore.save(...)` (which awaits `repo.add`) and setting the `saved` ref in the line after the await. Do not set it before, and do not set it in a `.then` that races the catch.
- **Card stays open after Save** (consistent with Story 1.3's keep-open decision) — there is no sidebar yet to "land" the saved card, and the learner may Save then immediately Replay. The three dismiss paths (Esc / outside-click / "×") remain the only way to close it. Recorded here so a reviewer does not flag the absence of auto-dismiss.
- The "Saved" confirmation and the save-error message are **interim** inline UI (like 1.2's "Subtitles not detected" and 1.3's replay error); the sidebar is their permanent home (Story 1.5, DD §4.9). Keep them non-blocking — no modal, no `alert` (NFR6, NFR9).

### Plain-text rendering — XSS (AC 5, NFR15)

- XSS is prevented **at render time** by Vue's `{{ }}` interpolation / `textContent`, which `PhraseCard.vue` already uses — there is **no rendering change** this story. Do **not** HTML-escape or strip the phrase when storing: store the exact selection (the cloud dedup key in Epic 3 is exact `phrase_text` equality — DD §6 — so any normalization here would later cause dedup misses). The invariant to preserve: never introduce `v-html` for user content anywhere. AC 5 is satisfied by keeping interpolation and storing raw text.

### File structure for this story

```
packages/extension/
├── wxt.config.ts                              (UPDATE — add permissions: ['storage'])
└── src/
    ├── lib/storage/                            (NEW folder)
    │   ├── card.ts                             (NEW — StoredCard type, CARDS_SCHEMA_VERSION, buildCard factory)
    │   ├── card.test.ts                        (NEW — buildCard unit tests)
    │   └── cards-repository.ts                 (NEW — WXT storage.defineItem; getAll/add)
    ├── stores/                                 (NEW folder)
    │   ├── phrases.ts                          (NEW — Pinia Phrases store: hydrate, save)
    │   └── phrases.test.ts                     (NEW — store unit tests, repo mocked)
    └── entrypoints/content/
        └── App.vue                             (UPDATE — wire onSave + hydrate + interim Save confirmation/error)
```
No backend or `shared/` changes. No new runtime dependencies (WXT's `storage` ships with WXT; Pinia is already a dependency).

### Project Structure Notes

- Additive within the Story 1.2/1.3 layout. New `lib/storage/` and `stores/` folders are first-of-kind — keep the established no-semicolon, no-`any` TS style of the existing `lib/` files. The platform-boundary split holds: storage is platform-agnostic; only the adapter knows YouTube.
- The `StoredCard` shape intentionally mirrors the DD §6 `cards` table (snake_case) so the Epic 3 `POST /cards` upload maps field-for-field with no transform. Document the choice in the Change Log.

### Testing standards (DD-11)

- Vitest only. `vitest.config.ts` runs `environment: 'node'`, `include: ['src/**/*.test.ts']` — your new `*.test.ts` files are auto-picked. Pure logic (`buildCard`) and the store (with the repository mocked) are unit-tested (~70% target). The storage-API-coupled `cards-repository.ts` is **manual-tested** (Task 7) because `chrome.storage` is absent under node — so keep it a thin pass-through with no branching logic to test. Run `pnpm --filter extension typecheck` and `pnpm --filter extension test` before marking done; both gate CI.

### Previous story intelligence (Stories 1.1–1.3)

- Story 1.3 left `onPlay` with the canonical interim-message pattern (ref + 3 s auto-hide timer cleared on unmount and on new selection) — copy it for Save; don't invent a different mechanism.
- The shadow-root host tag is `say-again-ui` (used in outside-click `composedPath` detection) — don't rename it; the Save button being inside it is what keeps the card open after Save.
- The Vue app re-mounts per `/watch` SPA navigation (Story 1.1's `index.ts`); rely on `onMounted` for `hydrate()` — do not add an SPA listener.
- `tsc --noEmit` `.vue` shims already exist (`src/vue-shim.d.ts`); a `.vue` edit is covered.
- Pinia is created in `content/index.ts`'s `onMount` and the app is mounted into the shadow container — `usePhrasesStore()` resolves against that instance; do not create another Pinia or call `createPinia()` in `App.vue`.
- WXT (`^0.19.0`) exposes the storage API at `wxt/storage`. With versioning, `defineItem`'s `fallback` (or `defaultValue`) is required — use `fallback: []`.

### References

- Story ACs & user story [Source: _bmad-output/planning-artifacts/epics.md#Story 1.4]
- Storage layer, repository abstraction, schema versioning & migration [Source: docs/mvp/dd.md#4.5]
- Pinia stores (Phrases reads/writes through the repository) [Source: docs/mvp/dd.md#4.4]
- `cards` table — exact record shape (snake_case), dedup key uses exact `phrase_text` [Source: docs/mvp/dd.md#6]
- `chrome.storage.local` for MVP, no IndexedDB [Source: docs/mvp/dd.md#4.5], [Source: docs/temp/storage-strategy.md], [Source: docs/mvp/considerations.md#T-7]
- Schema versioning via `schema_version` + ordered idempotent migrations [Source: _bmad-output/planning-artifacts/epics.md#A-12], [Source: docs/mvp/dd.md#4.5]
- Save confirmation only after local write completes [Source: epics.md#NFR7]; non-blocking, never freezes UI [Source: epics.md#NFR6, #NFR9]
- Plain-text rendering / no HTML injection [Source: epics.md#NFR15], [Source: docs/mvp/dd.md#8]
- Auth tokens (not cards) are the background-worker-owned secret [Source: epics.md#NFR13], [Source: docs/mvp/dd.md#4.1, #8]
- Testing strategy (stores + pure logic unit-tested; DOM/storage code manual) [Source: docs/mvp/dd.md#DD-11]
- VideoPlayerAdapter `getCurrentVideoInfo` / `VideoInfo` [Source: docs/mvp/dd.md#4.2], [Source: packages/extension/src/lib/adapters/video-player-adapter.ts]
- Error surfacing non-blocking, contained blast radius [Source: docs/mvp/dd.md#4.9]
- WXT storage API (`storage.defineItem`, `version`, `migrations`, `fallback`, `storage` permission) [Source: https://wxt.dev/storage]
- Existing code at baseline [Source: packages/extension/src/entrypoints/content/App.vue, .../content/index.ts, .../components/PhraseCard.vue, .../lib/capture/use-subtitle-capture.ts, .../lib/adapters/*.ts, packages/extension/wxt.config.ts]

## Dev Agent Record

### Agent Model Used

claude-opus-4-8 (BMAD dev-story workflow)

### Debug Log References

- `pnpm --filter extension test` → 15/15 pass (card.test.ts 5, phrases.test.ts 3, timedtext.test.ts 7).
- `pnpm --filter extension typecheck` → clean (`wxt prepare` + `tsc --noEmit`).
- `pnpm --filter extension build` → built `chrome-mv3`; emitted `manifest.json` contains `"permissions":["storage"]`.
- One mid-implementation fix: the store unit test initially asserted `store.cards[0]` `toBe(added)`; Pinia returns a reactive proxy of the array element, so reference equality fails. Switched the assertion to compare `.id` (value identity), which is the meaningful invariant.

### Completion Notes List

- **AC 1 (write-then-confirm):** `App.vue` `onSave` awaits `phrasesStore.save(...)`, which awaits `repo.add`, and only sets the `saved` ref on the line after the await — never optimistically. A store unit test pins this ordering: while `repo.add` is unresolved, in-memory `cards` stays empty.
- **AC 2 (record shape):** `buildCard` produces the exact snake_case DD §6 shape with the required defaults (`translation: null`, `translation_status: 'pending'`, `translation_lang: null`, `platform: 'youtube'`); covered by `card.test.ts`.
- **AC 3 (schema versioning):** delegated to WXT `storage.defineItem({ version: 1, migrations: {} })`. Version is persisted as item metadata; the migration chain runs lazily on first `getValue()`, i.e. before the store reads — satisfying migrate-before-read. This is a deliberate, documented variance from DD §4.5's "background-worker-startup" wording (same guarantee, no content-script/background race). `version: 1` is the baseline; `migrations` is empty (no prior shape).
- **AC 4 (hydrate on init):** `phrasesStore.hydrate()` is called from the existing `onMounted`; the Vue app re-mounts per `/watch` SPA navigation, so cards re-hydrate per video.
- **AC 5 (plain-text / no XSS):** no rendering change — `PhraseCard.vue` already uses `{{ }}` interpolation. `buildCard` stores the raw selection verbatim (no escaping) so the Epic 3 exact-`phrase_text` dedup key is preserved; the no-`v-html` invariant holds.
- **Layering (DD §4.4/§4.5):** UI → store → repository; only `cards-repository.ts` imports `wxt/storage`. The repository is a thin pass-through (no branching), so it is manual-tested (Task 7), not unit-tested — `chrome.storage` is absent under `environment: 'node'`.
- **Storage accessed direct from the content-script store** (no background-worker broker) — cards are not secret (NFR13 concerns auth tokens), and the content-script chrome.* APIs are isolated-world. Networked writes move to the background worker in Epic 3.
- **Task 7 (manual verification on a live YouTube page) is pending user confirmation** — it requires loading the unpacked build in Chrome and interacting with a real `/watch` page, which the agent cannot drive. The programmatically verifiable parts (build succeeds, manifest carries `storage`) are done.

### File List

- `packages/extension/wxt.config.ts` (UPDATE — added `permissions: ['storage']`)
- `packages/extension/src/lib/storage/card.ts` (NEW — `StoredCard`/`TranslationStatus` types, `CARDS_SCHEMA_VERSION`, `buildCard` factory)
- `packages/extension/src/lib/storage/card.test.ts` (NEW — `buildCard` unit tests)
- `packages/extension/src/lib/storage/cards-repository.ts` (NEW — WXT `storage.defineItem` cards repo; `getAll`/`add`)
- `packages/extension/src/stores/phrases.ts` (NEW — Pinia Phrases store: `hydrate`, `save`)
- `packages/extension/src/stores/phrases.test.ts` (NEW — store unit tests, repo mocked)
- `packages/extension/src/entrypoints/content/App.vue` (UPDATE — wired `onSave`, `hydrate` on mount, interim Saved/error feedback)

## Change Log

- 2026-06-19: Task 7 manual verification passed (user Lev, all 5 checks). Story → **review**. Architecture sanity-check confirmed: WXT versioning is not a layer leak (all `wxt/storage`/`defineItem`/`version`/`migrations` knowledge stays in `cards-repository.ts`; store/UI never see it — T-25 is a migration-*timing* variance, not a boundary change), and it has no negative effect on the Epic 3 cloud cache / merge (the version is metadata outside the cards, untouched by the dedup key; first-access migration actually serves multiple readers — store hydrate + future MergeService — more safely than a single startup pass).
- 2026-06-19: Story 1.4 implemented (Tasks 1–6). Added `storage` manifest permission; `StoredCard` (DD §6 snake_case) type + `buildCard` pure factory; WXT `storage.defineItem` cards repository (`getAll`/`add`, prepend newest-first); Phrases Pinia store (`hydrate`/`save`, write awaited before in-memory update); `App.vue` wired (`onSave` gated on completed write per NFR7, `hydrate` on mount, interim Saved/error message mirroring the replayError pattern, card stays open). 8 new unit tests (buildCard + store, repo mocked) — 15/15 pass; typecheck clean; build emits `"permissions":["storage"]`. **Schema-versioning variance:** delegated to WXT `version`/`migrations` (migrate-on-first-access) instead of DD §4.5's literal background-worker-startup pass — same migrate-before-read/ordered/idempotent guarantee, avoids a content-script/background race; to be recorded in `considerations.md`. **Storage-access interpretation:** local card reads/writes go direct from the content-script store (no background-worker broker) — NFR13's broker requirement targets auth tokens, not non-secret cards. Task 7 (live-YouTube manual verification) pending user confirmation.
- 2026-06-19: Story 1.4 drafted (ready-for-dev). Save persists a `StoredCard` (DD §6 snake_case shape) to `chrome.storage.local` via a WXT `storage.defineItem` cards repository behind a Phrases Pinia store; `storage` manifest permission added; schema versioning delegated to WXT's `version`/`migrations` (migrate-on-first-access — a documented variance from DD §4.5's background-worker-startup wording, same migrate-before-read guarantee); confirmation gated on the completed write (NFR7) via an interim inline message (final home: sidebar, Story 1.5); card stays open after Save. New `buildCard` factory and store unit-tested; storage-coupled repository manual-tested (DD-11). 100-card limit (Story 1.7), list/delete (Story 1.5), translation (Epic 2), and cloud sync (Epic 3) explicitly deferred.
