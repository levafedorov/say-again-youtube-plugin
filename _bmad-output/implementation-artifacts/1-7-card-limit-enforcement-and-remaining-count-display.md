---
baseline_commit: e9fbe98
---

# Story 1.7: Card Limit Enforcement & Remaining Count Display

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As a language learner,
I want to see how many phrase cards I have left before reaching the 100-card limit and be clearly notified when I reach it,
so that I understand my collection capacity and am not surprised when saving is blocked.

## Acceptance Criteria

1. **Given** fewer than 100 cards are saved, **When** the sidebar is open, **Then** it displays the count of remaining cards toward the 100-card limit. (FR10, AC-61, SRS §4.3, UX-DR2, DD-09)

2. **Given** a card is saved or deleted, **When** the action completes, **Then** the remaining count in the sidebar updates immediately. (FR10, AC-61, SRS §4.3)

3. **Given** exactly 100 cards are saved, **When** I press Save on the phrase card, **Then** a client-side pre-check runs before any write attempt, the save is blocked, and a limit-reached notice is shown; no card is written to storage. (FR11, AC-15, SRS §4.3, DD §4.3 client pre-check, DD-09, UX-DR3)

4. **Given** the 100-card limit is reached, **Then** all existing cards remain fully accessible: they can be viewed, replayed, and deleted. (FR11, CON-08, SRS §4.3, §4.8)

5. **Given** 100 cards are saved and I delete one, **When** the deletion completes, **Then** the count drops to 99 and the next Save attempt is permitted. (FR11, AC-61, SRS §4.3)

## Tasks / Subtasks

- [x] **Task 1: Add the limit constant + count getters to the Phrases store** (AC: 1, 2, 3, 5) — DD §4.4, §4.3 (client pre-check), `cards-repository.ts:27`
  - [x] In `packages/extension/src/stores/phrases.ts`, export a top-level constant `export const FREE_CARD_LIMIT = 100`. This is the single source of truth for the free/anonymous cap (FR23, CON-08, SRS §4.5). Put it in the store (not the repository — `cards-repository.ts:27` explicitly defers the pre-check to this story, and not in `card.ts` which is the pure record shape) so the store stays the one chokepoint that owns count logic.
  - [x] Add two derived getters off the existing `cards` ref:
    ```ts
    const count = computed(() => cards.value.length)
    const remaining = computed(() => Math.max(0, FREE_CARD_LIMIT - cards.value.length))
    const atLimit = computed(() => cards.value.length >= FREE_CARD_LIMIT)
    ```
    Use `>=` (not `===`) so a defensively-loaded over-100 collection (e.g. a future hydration path) is still treated as at-limit, and `Math.max(0, …)` so `remaining` never goes negative. Return `count`, `remaining`, `atLimit` from the store alongside the existing exports.
  - [x] **Forward-compat note (do NOT implement now):** in Epic 4 (Story 4.2) the cap becomes subscription-derived — a subscribed user has *unlimited* storage (FR23, DD §4.4 "Auth store … subscription status and card limit"). When the Auth store lands, `atLimit`/`remaining` will additionally consult `auth.subscriptionStatus` (active ⇒ never at limit, counter hidden). For this story there is **no Auth store and no subscription** — everyone is the anonymous free tier, so the constant `100` is the whole rule. Record this in Dev Notes so the 4.2 author knows where it slots in. **Do not** add subscription awareness, the Upgrade button, or the "Create account / Sign in" nudge — those are **Story 4.2**, explicitly out of scope here.

- [x] **Task 2: Enforce the pre-check inside `save()` (the authoritative guard)** (AC: 3) — DD §4.3, NFR7
  - [x] Define a typed error so callers can distinguish a blocked-by-limit save from a generic write failure:
    ```ts
    export class CardLimitReachedError extends Error {
      constructor() {
        super('Card limit reached')
        this.name = 'CardLimitReachedError'
      }
    }
    ```
    Export it from `stores/phrases.ts` (co-located with the limit it enforces). There is no existing error-class pattern in the extension (the adapter uses boolean typed-failures; stores use try/catch) — introduce this minimal one because `save()` currently returns `Promise<void>` and `App.vue` already `await`s it inside a try/catch, so a typed throw is the lowest-friction way to signal "blocked" without changing the call shape.
  - [x] At the very top of `save(phrase, info)` — **before** `buildCard` and **before** any `repo.add` — guard:
    ```ts
    async function save(phrase: SelectedPhrase, info: VideoInfo) {
      if (cards.value.length >= FREE_CARD_LIMIT) throw new CardLimitReachedError()
      const card = buildCard(phrase, info, new Date())
      await repo.add(card)
      cards.value = [card, ...cards.value]
    }
    ```
    This is the AC-3 "client-side pre-check **before any write attempt**": no `buildCard`, no `repo.add`, nothing reaches `chrome.storage.local`. The store is the chokepoint, so the guarantee holds no matter which caller invokes `save()` (the phrase card today; the future SyncEngine path stays protected too). **Do not** put the guard in `cards-repository.ts` (`add` stays a thin pass-through, per its own comment at line 27) or in the UI alone (a UI-only check could be bypassed).

- [x] **Task 3: Phrase-card Save flow — block at limit + inline feedback** (AC: 3) — DD §4.9, UX-DR9
  - [x] In `packages/extension/src/entrypoints/content/App.vue`, extend the inline banner system (currently `degraded` / `replayError` / `saved` / `saveError`) with a **limit** state. Add `const limitReached = ref(false)` and render it as a fourth mutually-exclusive banner using the existing `$style.degraded` styling, e.g.:
    ```html
    <p v-else-if="limitReached" :class="$style.degraded">Limit reached — delete a card to save more.</p>
    ```
    Place it in the same `v-if/v-else-if` chain as `saved`/`saveError`. Copy is informational only — **no Upgrade affordance** (Story 4.2). Keep it consistent with the existing 3 s auto-hide discipline.
  - [x] Fold `limitReached` into the existing feedback helpers so the banners stay mutually exclusive: clear it in `clearSaveFeedback()` (set `limitReached.value = false`) and extend `flashSaveFeedback` to accept `'limit'` (or add a sibling `flashLimitReached()` that mirrors it with the same `saveFeedbackTimer`). Whichever you pick, reuse the single `saveFeedbackTimer` and the `clearReplayError()` + `clearSaveFeedback()` reset so two banners never show at once (the existing invariant).
  - [x] In `onSave()`, short-circuit on the limit **before** calling the store, for instant point-of-action feedback (the phrase card can be over the video with the sidebar collapsed, so the sidebar notice alone isn't enough at the moment of the click):
    ```ts
    async function onSave() {
      if (!selectedPhrase.value || saving) return
      if (phrasesStore.atLimit) { flashSaveFeedback('limit'); return }   // instant, no write attempted
      saving = true
      try {
        await phrasesStore.save(selectedPhrase.value, adapter.getCurrentVideoInfo())
        flashSaveFeedback('saved')
      } catch (e) {
        if (e instanceof CardLimitReachedError) flashSaveFeedback('limit')  // defensive: store is authoritative
        else flashSaveFeedback('error')
        return
      } finally {
        saving = false
      }
    }
    ```
    The up-front `atLimit` check is the normal path (no error-as-control-flow); the `instanceof CardLimitReachedError` branch is defense-in-depth so the store's authoritative guard (Task 2) still maps to the limit banner rather than a generic "Couldn't save". Import `CardLimitReachedError` from `../../stores/phrases`. **Leave the keep-card-open behaviour as-is** (Story 1.3 decision) — the card stays open after a blocked save so the user can dismiss it themselves.

- [x] **Task 4: Sidebar — remaining-count display + persistent limit-reached notice** (AC: 1, 2, 3) — UX-DR2, UX-DR3, DD-09, SRS §4.3
  - [x] In `packages/extension/src/components/Sidebar.vue`, in the **list-view body** (the `v-else-if="uiStore.sidebarOpen"` block — **not** the settings view), surface the count. Read it reactively from the store getter — **do not** recompute from `cards.length` in the component:
    ```html
    <p v-if="phrasesStore.atLimit" :class="$style.limitNotice">
      Limit reached (100/100). Delete a card to save a new one.
    </p>
    <p v-else :class="$style.counter">{{ phrasesStore.remaining }} of 100 cards remaining</p>
    ```
    Because `remaining`/`atLimit` are computed off the store's `cards` ref, the count updates **immediately** on every save and delete with no extra wiring (AC 2, AC 5) — the same reactivity that already drives `visibleCards`. Position it near the top of the body (by the "Current video only" filter / above the list) so it reads as collection status, matching the UX-DR2 "remaining-card counter" placement.
  - [x] The **limit-reached notice** is the DD-09 / UX-DR3 home for the persistent notice: it appears in the sidebar automatically whenever `atLimit` is true (count hit 100), independent of any Save attempt. Keep it **non-blocking** (a styled `<p>`, never a modal — DD-03, UX-DR9). **No Upgrade button / no account nudge** in it — those are Story 4.2.
  - [x] **Styling (DD-07):** add `.counter` (muted/secondary, like `.filter`/`.empty` — `#aaa`/`#ccc`) and `.limitNotice` (a warning tone — reuse the existing `.notice` amber `#ffd27f`, or a distinct accent) in the component's `<style module>`, matching the dark `Sidebar.vue` conventions. No new global styles, no utility framework.
  - [x] The counter is static text (a number + fixed copy) — no user-generated content — so the NFR15 plain-text invariant isn't exercised, but keep using `{{ }}` interpolation (never `v-html`).

- [x] **Task 5: Unit tests for the store limit logic** (AC: 1, 2, 3, 5) — DD-11
  - [x] Extend `packages/extension/src/stores/phrases.test.ts` (repository already mocked there; `setActivePinia(createPinia())` per test). Add cases:
    - `remaining` is `FREE_CARD_LIMIT - count` and clamps at 0; `atLimit` is false below the cap, true at the cap. Drive it by hydrating a known number of cards (use the existing `makeCard('id', …)` helper; generate an array of 100 to hit the cap — `Array.from({ length: 100 }, (_, i) => makeCard(String(i)))`).
    - `save()` **throws `CardLimitReachedError`** when at the cap **and does not call `repo.add`** (assert `repo.add` not called and `cards.length` unchanged — proves "no write attempt", AC 3).
    - `save()` **succeeds** at 99 cards (one below the cap) — `repo.add` called once, count becomes 100 (the boundary).
    - After `remove()` drops the count from 100 to 99, `atLimit` is false again and a subsequent `save()` is permitted (AC 5).
  - [x] **Not** unit-tested (manual via Task 6, per DD-11): `Sidebar.vue` and `App.vue` (Vue components are **skip** per DD-11) and the inline-banner timer behaviour (already manual for `saved`/`replayError`). The store is the only new pure logic, and it carries the load-bearing guarantee — that's where the tests go.
  - [x] Run `pnpm --filter extension typecheck` and `pnpm --filter extension test` before marking done — both gate CI. The existing suite (25/25 across 5 files at baseline) plus the new phrases-store cases must pass; `pnpm --filter extension build` must still emit `chrome-mv3` cleanly.

- [x] **Task 6: Manual verification on YouTube** (AC: 1–5) — DD-11 *(YouTube-DOM-dependent; manual only, performed by Lev)* — **verified by Lev 2026-06-21.**
  - [x] Build (`pnpm --filter extension build`), load unpacked in Chrome; on a `/watch` video with captions ON, open the sidebar (▶). With a few cards saved, confirm the body shows **"N of 100 cards remaining"** with the correct N (AC 1).
  - [x] Save a new phrase → the counter decrements by one **immediately**, no reload (AC 2). Delete a card → the counter increments by one immediately (AC 2/5).
  - [x] Drive the collection to 100 cards (fastest: DevTools → Application → Extension storage → set `local:cards` to a 100-element array, then reload; or save repeatedly). Confirm the sidebar swaps the counter for the **limit-reached notice** (AC 3 home).
  - [x] With 100 cards, select a subtitle phrase and press **Save** → no "Saved" appears, the inline **"Limit reached…"** banner shows instead, and DevTools confirms `local:cards` still has exactly 100 entries (no write — AC 3). Verify existing cards still **view / replay / delete** normally at the limit (AC 4).
  - [x] Delete one card (now 99) → the limit notice is replaced by **"1 of 100 cards remaining"**, and the next phrase **Save succeeds** and is confirmed (AC 5).
  - [x] Regression spot-check: phrase card (1.2), replay (1.3), save below the limit (1.4), sidebar list/filter/delete (1.5), and hover-to-pause + settings panel (1.6) all still work; the settings view does **not** show the counter (it belongs to the list view only).

### Review Findings

_Code review 2026-06-21 (bmad-code-review, 3 layers: Blind Hunter / Edge Case Hunter / Acceptance Auditor). Acceptance Auditor: no AC violations — all of AC 1–5 satisfied, no out-of-scope leakage. 20 raw findings → 3 actionable (12 dismissed as noise/false-positives/by-design)._

- [x] [Review][Decision] Cross-tab / multi-context cap bypass — `save()`'s guard and `repo.add()` both check only in-memory `cards.value`; there is no `storage.watch`/`onChanged` reconciliation and no limit re-check at the storage boundary, so two tabs each at 99 can both pass the guard and write → `local:cards` exceeds 100. **RESOLVED 2026-06-21 — accepted as an MVP trade-off, no code change.** The client limit is best-effort/instant-feedback only; the real backstop is the server-side 403 `limit_reached` (Story 4.2) plus the merge-upload at first sign-in (Story 3.5), both already on the roadmap and already designated as the enforcement point by DD §4.3 / DD-09. The only residual is a pure-anonymous user who never signs in (local-only, no backend) overshooting by a card or two across tabs — harmless, existing cards stay accessible. Not separately documented in considerations.md (DD §4.3/DD-09 already cover it). [phrases.ts:75, cards-repository.ts `add()`]
- [x] [Review][Patch] Limit notice hardcodes `{LIMIT}/{LIMIT}` instead of the real count — **FIXED 2026-06-21:** numerator now reads `{{ phrasesStore.count }}` so an over-cap collection reports honestly. [Sidebar.vue:56]
- [x] [Review][Defer→Fixed] `hydrate()` full-replace could drop a just-saved card on a concurrent `/watch` SPA remount [phrases.ts `hydrate()`, App.vue `onMounted`] — **RESOLVED 2026-06-21 (retro follow-up, T-29):** serialized write-queue in `cards-repository.ts` + `getAll()` awaits it, so hydrate reads only after in-flight writes land (`cards-repository.test.ts`). Deeper persistent-store refactor still deferred to Epic 3 (considerations T-29).

## Dev Notes

### What this story IS and IS NOT

**IS:** the **client-side 100-card limit** end-to-end for the anonymous/free tier — a `FREE_CARD_LIMIT = 100` constant + `remaining`/`atLimit`/`count` getters on the Phrases store, an **authoritative pre-check inside `save()`** (throws `CardLimitReachedError` before any write — AC 3), a **remaining-count display** and a **persistent limit-reached notice** in the sidebar list view (DD-09 / UX-DR2 / UX-DR3), and an **inline "Limit reached" banner** on the phrase card when a Save is blocked at the cap. Pure additive layering on Stories 1.4–1.6; the count is reactive off the existing `cards` ref so it updates instantly on save/delete with no extra plumbing.

**IS NOT (deferred — do not implement):**
- **Upgrade button + Stripe Payment Link + "Create account / Sign in" nudge** — **Story 4.2 (Epic 4)**. DD-09 lists the counter, the limit notice, the Upgrade button, and the account nudge as sidebar elements, but **only the counter and the notice are this story**. Do not add the Upgrade affordance or the auth nudge.
- **Subscription awareness / unlimited tier / Auth store** — **Epic 3/4**. There is no Auth store yet; the cap is a flat constant `100`. The `atLimit`/`remaining` getters become subscription-aware in Story 4.2 (active ⇒ unlimited, counter hidden) — leave a forward-compat note, implement nothing.
- **Server-side `limit_reached` (403) enforcement** — **Story 4.2 / Epic 3** (`POST /cards`). This story is local-only; no backend, no `shared/` change. DD §4.3 / DD-09 are explicit that the client pre-check is for *instant feedback* and the 403 is the *server-side backstop* — the backstop is not built here.
- **Card archival / 30-day grace on downgrade** — target-stage, deferred (SRS §4.5 "Deferred", considerations T-5). Not in MVP at all.
- **Translation, pending indicators, native language** — Epic 2. Untouched.

### Current state of the files you will touch — READ THESE FIRST

`packages/extension/src/stores/phrases.ts` (Stories 1.4/1.5):
- A `defineStore('phrases', …)` setup store holding `cards = ref<StoredCard[]>([])`. Exposes `byNewest` (computed reverse-chronological), `cardsForVideo(videoId)`, `hydrate()`, `save(phrase, info)` (builds via `buildCard`, awaits `repo.add`, then prepends in memory — the write is awaited before returning so the caller's confirmation is gated on it, NFR7), and `remove(id)`. **You add** `FREE_CARD_LIMIT`, the `count`/`remaining`/`atLimit` computeds, the `CardLimitReachedError` class, and the guard at the top of `save()`. Do not change the existing await-before-reflect discipline.

`packages/extension/src/lib/storage/cards-repository.ts` (Story 1.4):
- The **only** `wxt/storage` importer for cards. `add()` is a thin prepend read-modify-write and **explicitly says at line 27: "No 100-card limit here — that pre-check is Story 1.7."** Honour that — the guard goes in the store's `save()`, **not** here. Keep `add`/`remove` thin pass-throughs.

`packages/extension/src/lib/storage/card.ts` (Story 1.4):
- Pure record shape (`StoredCard`) + `buildCard(phrase, info, now)` + `CARDS_SCHEMA_VERSION`. **No change** — the limit is a business rule that lives in the store, not the record module. (Mentioned only so you don't put the constant here.)

`packages/extension/src/entrypoints/content/App.vue` (Stories 1.2–1.6):
- Owns the single `adapter`, the phrase-card capture wiring, and the inline banner system: `degraded` / `replayError` / `saved` / `saveError`, each a `ref` with a shared `saveFeedbackTimer` (3 s auto-hide) and the `clearReplayError()`+`clearSaveFeedback()` reset that keeps banners mutually exclusive. `onSave()` guards re-entry with a `saving` flag, awaits `phrasesStore.save(...)`, then `flashSaveFeedback('saved')`/`('error')`. **You add** a `limitReached` banner + the `atLimit` short-circuit + the `CardLimitReachedError` catch branch. **Do not** touch the capture / hover-to-pause / Esc / outside-click wiring.

`packages/extension/src/components/Sidebar.vue` (Stories 1.5/1.6):
- The fixed-position shadow-host panel. Two body views: the **settings view** (`v-if="uiStore.sidebarOpen && showSettings"`) and the **list view** (`v-else-if="uiStore.sidebarOpen"`). The list view already has the `currentVideoOnly` filter, the `navigatingAway`/`actionError` `.notice` messages, the empty state, and the `visibleCards` list. It already imports `usePhrasesStore`. **You add** the counter + limit notice **in the list view only**, reading `phrasesStore.remaining`/`phrasesStore.atLimit`, plus `.counter`/`.limitNotice` CSS-module styles. There is an existing `.notice` amber style (`#ffd27f`) you can reuse/echo for the limit notice.

`packages/extension/src/stores/phrases.test.ts` (Stories 1.4/1.5):
- The test template: `vi.mock('../lib/storage/cards-repository', …)`, `setActivePinia(createPinia())` per test, a `makeCard(id, overrides)` helper, and a `phrase`/`info` fixture. Your new limit cases slot straight in — hydrate N cards via `repo.getAll` mock, then assert the getters and the `save()` throw/no-`repo.add`.

### Limit design — the load-bearing decisions

- **The store is the single chokepoint (AC 3 "before any write attempt").** The guard lives at the very top of `save()`, before `buildCard` and before `repo.add`, so *nothing* reaches `chrome.storage.local` when blocked. Putting it in the repository would muddy a deliberately-thin pass-through (its own comment defers the check to this story); putting it only in the UI could be bypassed by any other caller (e.g. the future SyncEngine save path, Epic 3). One guard, in the store, protects every path.
- **`>=` not `===`, and `Math.max(0, …)` (defensive boundaries).** AC 3 says *exactly 100* blocks; `>=` also blocks a defensively over-100 collection (a future hydration could in principle load more), and clamps `remaining` at 0 so the UI never shows a negative count. The boundary that must *succeed* is 99→100 (the 100th save is allowed; the 101st is blocked) — cover both in tests.
- **Reactivity is free (AC 2, AC 5).** `remaining`/`atLimit` are `computed` off the same `cards` ref that already drives `byNewest`/`visibleCards`. Every `save()`/`remove()` mutates `cards`, so the counter and the notice re-render immediately with zero extra wiring — do not add watchers or manual refreshes.
- **Two feedback surfaces, two jobs.** The **sidebar** notice (DD-09 / UX-DR3) is the *persistent* status: it shows whenever `atLimit`, even if the user never tries to save. The **phrase-card inline banner** (App.vue) is *point-of-action* feedback: the card can float over the video with the sidebar collapsed, so a blocked Save needs an immediate, local "Limit reached" message. Both are required to fully satisfy AC 3; neither alone covers the collapsed-sidebar case.
- **Typed error vs. boolean.** The adapter uses boolean typed-failures, but `save()` returns `Promise<void>` and is already `await`ed inside a try/catch, so a typed `throw` is the cleanest signal here — the up-front `atLimit` check is the normal path (no error-as-control-flow), and the `instanceof CardLimitReachedError` catch is defense-in-depth tying the store's authoritative guard back to the limit banner.

### Forward-compat for Epic 4 (Story 4.2) — note, don't build

- The cap becomes **subscription-derived**: `subscription_status = active` ⇒ unlimited (FR23, DD §4.4, §6 "Card limit is derived: active → unlimited; otherwise 100"). When the **Auth store** lands (Story 3.x/4.2), `atLimit`/`remaining` consult it (active ⇒ `atLimit` always false, counter hidden); the `FREE_CARD_LIMIT` constant stays as the free-tier number.
- Story 4.2 then adds, in the **same sidebar surface**, the **Upgrade button** (opens the Stripe Payment Link, routing a signed-out user to auth first) and the **"Create account / Sign in" nudge** — alongside the counter/notice this story ships. It also adds the **server-side 403 `limit_reached`** backstop on `POST /cards`, with this client pre-check kept for instant feedback (DD §4.3, DD-09, A-16). Build none of that now.

### Storage & state (carried-forward invariants) — DD §4.4/§4.5

- No storage-shape change: the limit is computed from the existing `cards` array length; `local:cards` and `CARDS_SCHEMA_VERSION` are untouched (no migration). Repository → store → UI layering holds: only `cards-repository.ts` imports `wxt/storage`; the store owns the limit logic; `Sidebar.vue`/`App.vue` read store getters.
- The platform boundary is untouched — the limit logic is entirely platform-agnostic (store + Vue), no adapter/DOM involvement.

### Plain-text / XSS, styling, glyphs (carried-forward invariants)

- The counter and notice are static text (number + fixed copy) — no user-generated content — so NFR15 isn't exercised here, but keep `{{ }}` interpolation, never `v-html`.
- CSS Modules in the shadow root (DD-07), matching `Sidebar.vue`'s dark conventions; reuse the existing `.notice` amber for the limit tone or add a sibling. No global styles, no utility framework, no icon deps (DD-08/A-10) — the counter/notice are plain text, no glyph needed.

### File structure for this story

```
packages/extension/src/
├── stores/
│   ├── phrases.ts         (UPDATE — FREE_CARD_LIMIT, count/remaining/atLimit getters,
│   │                        CardLimitReachedError, pre-check guard in save())
│   └── phrases.test.ts    (UPDATE — limit getters + save()-throws-at-cap + 99→100 boundary + delete-reopens cases)
├── components/
│   └── Sidebar.vue        (UPDATE — remaining counter + limit-reached notice in the list view + styles)
└── entrypoints/content/
    └── App.vue            (UPDATE — limitReached inline banner + atLimit short-circuit + CardLimitReachedError catch)
```
No new files, no backend or `shared/` changes, no new runtime dependencies. No new `local:*` item and no schema bump.

### Project Structure Notes

- Fully additive within the Stories 1.4–1.6 layout. The limit logic parallels the existing store getters (`byNewest`/`cardsForVideo`); the UI follows the existing `Sidebar.vue` `.notice` and `App.vue` banner patterns. Same no-semicolon / no-`any` TS style as the surrounding `stores/`, `components/`, and `entrypoints/` files. No deviation from the unified structure; no conflicts detected.

### Testing standards (DD-11)

- Vitest only; `environment: 'node'`, `include: ['src/**/*.test.ts']` (the extended `phrases.test.ts` is already picked up). **Unit-test the pure/store logic only:** the `remaining`/`atLimit` getters, the `save()` guard (throws + no `repo.add`), the 99→100 boundary, and the delete-reopens-save path — repository mocked, fresh Pinia, mirroring the existing `phrases.test.ts` cases.
- **Not** unit-tested (manual via Task 6, per DD-11): `Sidebar.vue` and `App.vue` (Vue components are **skip**), and the inline-banner timer behaviour (DOM/timer-coupled, like the existing `saved`/`replayError` banners). The store carries the load-bearing guarantee — that's where coverage goes.
- Run `pnpm --filter extension typecheck` and `pnpm --filter extension test` before marking done — both gate CI. Existing tests (25/25 across 5 files at baseline) plus the new phrases-store cases must pass; `pnpm --filter extension build` must emit `chrome-mv3` cleanly.

### Previous story intelligence (Stories 1.4–1.6)

- **Store-as-chokepoint (1.4):** `save()` already awaits the write before reflecting in memory (NFR7); the limit guard goes *in front* of that, keeping `save()` the one place that decides whether a write happens. `cards-repository.ts` stays a thin pass-through — its line-27 comment literally hands this pre-check to 1.7.
- **Reactive sidebar (1.5):** `visibleCards` is already a `computed` off the store; the counter/notice use the same reactivity, so "updates immediately" (AC 2/5) needs no new wiring. The list-view vs settings-view split (1.6) means the counter goes in the `v-else-if` list body, not the settings view.
- **Inline banner discipline (1.4/1.6):** App.vue's `saved`/`saveError`/`replayError` banners share one timer and a mutual-exclusion reset — extend that exact pattern for `limitReached` rather than inventing a new feedback mechanism. Banners stay inline (work while the sidebar is collapsed), per the Story 1.4 decision.
- **Glyphs over icon deps, CSS Modules, no teleport** (1.3/1.5/1.6, DD-07/DD-08/A-10/DD-03) — all hold; this story adds only plain-text elements and styles, no primitives.
- **Scope discipline (1.6 precedent):** 1.6 deliberately shipped only `hover_to_pause` and deferred `native_language` to 2.4. Mirror that here: ship only the counter + block, defer Upgrade/auth/subscription to 4.2 — keep the surface minimal so the Epic 4 work stays clean.

### References

- Story ACs & user story [Source: _bmad-output/planning-artifacts/epics.md#Story 1.7]
- Remaining-count display, block-and-notify at limit [Source: epics.md#FR10, #FR11]; [Source: docs/mvp/srs.md#4.3 (Phrase List → Data), #AC-15, #AC-61]; [Source: docs/mvp/urs.md#UN-16, #CON-08]
- 100-card cap for anonymous/free; existing cards stay accessible at the limit [Source: epics.md#FR23, #CON-08]; [Source: docs/mvp/srs.md#4.5 (card limits), #4.8]; [Source: docs/mvp/dd.md#§6 ("Card limit is derived: active → unlimited; otherwise 100")]
- Client-side pre-check for instant feedback; 403 server backstop is later [Source: docs/mvp/dd.md#4.3, #DD-09 (counter + limit-reached notice in the sidebar), #§4.1 error mapping (`limit_reached` 403)]; [Source: epics.md#A-16]
- Counter + limit-reached notice live in the sidebar, non-blocking [Source: epics.md#UX-DR2, #UX-DR3, #UX-DR9]; [Source: docs/mvp/dd.md#DD-09, #4.8 (UI reference)]
- Limit becomes subscription-derived + Upgrade button + account nudge are Story 4.2 (deferred) [Source: epics.md#Story 4.2, #FR23, #FR24]; [Source: docs/mvp/dd.md#DD-09]
- Phrases store / repository abstraction / no-limit-in-repo [Source: docs/mvp/dd.md#4.4, #4.5]; [Source: packages/extension/src/stores/phrases.ts, .../lib/storage/cards-repository.ts (line 27: pre-check deferred to 1.7)]
- Await-before-confirm save discipline (NFR7) [Source: epics.md#NFR7]; [Source: packages/extension/src/stores/phrases.ts (save), .../entrypoints/content/App.vue (onSave)]
- Non-blocking feedback / never modal-block capture [Source: epics.md#NFR9]; [Source: docs/mvp/dd.md#4.9, #UX-DR9]
- Existing inline-banner + sidebar-notice patterns [Source: packages/extension/src/entrypoints/content/App.vue, .../components/Sidebar.vue]
- Testing strategy (stores/pure logic unit-tested; components manual/skip) [Source: docs/mvp/dd.md#DD-11]
- Subscription downgrade / archival deferred from MVP [Source: docs/mvp/srs.md#4.5 (Deferred)]; [Source: docs/mvp/considerations.md#T-5]

## Dev Agent Record

### Agent Model Used

claude-opus-4-8 (BMAD create-story workflow)

### Debug Log References

- `pnpm --filter extension test` — 30/30 passing across 5 files (25 baseline + 5 new phrases-store limit cases).
- `pnpm --filter extension typecheck` — clean (`wxt prepare && tsc --noEmit`).
- `pnpm --filter extension build` — emits `chrome-mv3` cleanly (pre-existing @vueuse `/* #__PURE__ */` rollup warnings only, unrelated to this story).

### Completion Notes List

- **Tasks 1–5 complete** (the client-side limit, store-authoritative guard, both feedback surfaces, and store unit tests). **Task 6 (manual YouTube verification) is left unchecked** — it is explicitly a manual, YouTube-DOM-dependent gate to be performed by Lev (per DD-11). The story is otherwise dev-complete and the automated gates (typecheck, test, build) all pass; Task 6 should be run before final `done`.
- **Task 1 — store getters & constant:** `FREE_CARD_LIMIT = 100` exported from `stores/phrases.ts` as the single source of truth; `count`/`remaining`/`atLimit` computeds added off the existing `cards` ref (`>=` for at-limit, `Math.max(0, …)` clamp). Forward-compat note for the Epic 4 subscription-derived cap recorded in-code and in Dev Notes — nothing subscription-aware implemented.
- **Task 2 — authoritative guard:** `CardLimitReachedError` exported; pre-check at the very top of `save()`, before `buildCard` and `repo.add`, so no write reaches `chrome.storage.local` when blocked (AC 3). Repository left as a thin pass-through (its line-27 comment honoured).
- **Task 3 — App.vue inline banner:** added `limitReached` ref as a fourth mutually-exclusive banner reusing the shared `saveFeedbackTimer`; `flashSaveFeedback` extended to accept `'limit'`; `clearSaveFeedback()` clears it. `onSave()` short-circuits up-front on `phrasesStore.atLimit` (normal path, no write) and maps a caught `CardLimitReachedError` to the limit banner (defense-in-depth). No Upgrade affordance.
- **Task 4 — Sidebar:** counter (`{{ remaining }} of 100 cards remaining`) and persistent limit notice rendered in the list-view body only (not settings), reading `phrasesStore.remaining`/`atLimit` directly so they update immediately on save/delete. Added `.counter` (muted `#aaa`) and `.limitNotice` (amber `#ffd27f`) CSS-module styles. No Upgrade button / account nudge (Story 4.2).
- **Task 5 — tests:** 5 new cases in `phrases.test.ts` — getters below cap, clamp/at-limit at cap, `save()` throws + no `repo.add` at cap, 99→100 boundary succeeds, delete-at-cap re-opens save (AC 5). Red→green verified.
- **No storage-shape change, no `shared/`/backend change, no new deps.** Server-side 403 backstop, subscription/Auth store, and Upgrade/account-nudge all deferred to Epic 3/4 per scope.

### File List

- `packages/extension/src/stores/phrases.ts` (UPDATE — `FREE_CARD_LIMIT`, `CardLimitReachedError`, `count`/`remaining`/`atLimit` getters, pre-check guard in `save()`)
- `packages/extension/src/stores/phrases.test.ts` (UPDATE — 5 new limit-logic cases)
- `packages/extension/src/entrypoints/content/App.vue` (UPDATE — `limitReached` inline banner, `atLimit` short-circuit, `CardLimitReachedError` catch)
- `packages/extension/src/components/Sidebar.vue` (UPDATE — remaining counter + limit notice in list view + `.counter`/`.limitNotice` styles)
- `_bmad-output/implementation-artifacts/sprint-status.yaml` (UPDATE — story status → in-progress → review)
- `_bmad-output/implementation-artifacts/1-7-card-limit-enforcement-and-remaining-count-display.md` (UPDATE — task checkboxes, Dev Agent Record, status)

### Change Log

- 2026-06-21: Implemented client-side 100-card limit (Story 1.7) — `FREE_CARD_LIMIT` + `count`/`remaining`/`atLimit` getters and an authoritative `save()` pre-check (`CardLimitReachedError`) in the Phrases store; remaining-count display + persistent limit-reached notice in the sidebar list view; inline "Limit reached" banner on the phrase card. Added 5 store unit tests (30/30 passing). Tasks 1–5 done; Task 6 (manual YouTube verification by Lev) pending. Status → review.
- 2026-06-21: Code review (bmad-code-review, 3 layers) — no AC violations; 1 patch applied (limit notice shows real `count`/100 instead of hardcoded `100/100`), 1 cross-tab cap-bypass finding accepted as MVP trade-off (server-403 backstop is Story 4.2/3.5), 1 pre-existing `hydrate()` race deferred. Status → done.
- 2026-06-21: Task 6 manual YouTube verification completed by Lev — all of AC 1–5 confirmed live; story fully complete.
