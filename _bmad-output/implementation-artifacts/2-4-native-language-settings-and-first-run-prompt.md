---
baseline_commit: ca57018
---

# Story 2.4: Native Language Settings & First-Run Prompt

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As a language learner,
I want to set my native language once in settings and be prompted to choose it on my very first phrase selection if I haven't set it yet,
so that all translations appear in the language I understand without any manual configuration each time.

> **This is the final story of Epic 2 — it builds the *only missing UI* for a data + retry pipeline that is already complete.** Stories 2.1–2.3 wired translation end-to-end (`POST /translate`, save-time snapshot, pending badge, background auto-retry). The one thing they deliberately left unbuilt is **the way a user actually picks `native_language`**: the settings store field exists, the storage item exists, the capture flow already *reads* `settingsStore.nativeLanguage` and *skips translation when it is null* — but there is no picker and no first-run prompt, so `native_language` is permanently `null` and **no translation can ever fire in the real product**. 2.4 closes that loop: a searchable language picker in the settings panel, and a first-run prompt that appears on the first phrase selection when no language is set. **No new data layer, no storage migration, no backend, no shared-package change** — this is a pure extension-UI story that wires existing seams together.

## Acceptance Criteria

1. **Given** the settings panel is open, **When** I view the native language field, **Then** it shows a searchable autocomplete input; I can type to filter the fixed supported-language list sourced from `shared/`; only languages the backend can translate to are offered.
2. **Given** I select a native language in settings, **When** the selection is confirmed, **Then** it is saved to `chrome.storage.local` immediately and all subsequent translation requests use this language.
3. **Given** no native language is configured and I select subtitle text, **When** the phrase card would normally trigger a translation request, **Then** the first-run language prompt appears instead — the phrase text is captured and the card is built, but the translation request is not sent yet.
4. **Given** the first-run prompt is showing, **When** I select a language and confirm, **Then** the language is saved to settings, the translation request is sent with the selected language, and the phrase card displays the translation normally.
5. **Given** the native language list is shown in settings or the first-run prompt, **Then** no network request is made to retrieve it — it is bundled from `shared/` and available offline and at first run.
6. **Given** I change the native language in settings after saving cards, **When** I capture a new phrase, **Then** the new phrase card shows a translation in the updated language. **And** already-saved cards keep the translation captured at their save time and are not re-translated; the sidebar may show translations in different languages across cards.

### Acceptance criteria not stated in the epic but required to leave the system working (the dev agent owns these)

7. **Given** the first-run prompt is showing and I dismiss it (Esc / outside click / a "Cancel"/× affordance) **without** choosing a language, **Then** no language is saved and no translation request is sent; the phrase card remains usable — I can still Save (the card persists `pending` with `translation_lang: null`, which Story 2.3's retry pass correctly skips, AC 7) or Dismiss. Capture/replay are **never** blocked (NFR9). The prompt does **not** reappear for the same selection unless I make a new selection.
8. **Given** a native language **is** already configured, **When** I select subtitle text, **Then** the first-run prompt does **not** appear and translation fires immediately exactly as it does today (no regression to the Story 2.2 flow). The prompt is strictly a first-time/`null`-language affordance.
9. **Given** the language picker is rendered inside the shadow-root UI host, **Then** it renders **inline** with `position: fixed` — no Vue `<Teleport>` and no Reka UI portal (`ComboboxPortal`/`DialogPortal` omitted) — consistent with DD-03 and the existing PhraseCard/Sidebar overlays. User-generated/label text renders as plain text, never `v-html` (NFR15).
10. **Given** the picker only ever emits a `code` drawn from `SUPPORTED_LANGUAGES`, **Then** the value handed to `translate(...)` and stored in `native_language` is always a valid `SupportedLanguageCode` — the existing `as SupportedLanguageCode` cast in `App.vue` stays sound and the backend can never receive a `targetLang` it would reject as `validation_failed`.

## Tasks / Subtasks

> **Before writing code, read Dev Notes → "What is already built (do NOT rebuild)" and "The capture → first-run → translate flow".** The riskiest mistakes here are (a) rebuilding the settings store / storage layer that already exists, (b) using a Reka portal or `<Teleport>` (breaks the shadow-root rule DD-03), and (c) breaking the existing translate-on-selection path for users who already have a language set (AC 8 regression).

- [x] **Task 1 — Pure language-filter helper + unit tests (AC: 1, 5, 10)** [A-08, T-16, shared/languages.ts]
  - [x] Add a pure function `filterLanguages(query: string): readonly SupportedLanguage[]` (e.g. `src/lib/languages/filter-languages.ts`) that filters `SUPPORTED_LANGUAGES` (imported from `@say-again/shared`) by case-insensitive substring match on `label` (and optionally `code`). Empty/whitespace query → return the full list. No network, no storage, no Vue — a pure list→list transform so it unit-tests trivially (mirror the injected/pure-seam discipline of 2.1–2.3).
  - [x] Unit tests: empty query → full list; partial label match (`"ru"` → Russian, plus any label containing "ru"); case-insensitivity; no match → empty list; result items are the real `SUPPORTED_LANGUAGES` entries (so the picker can never offer a non-translatable code, AC 1/10).
  - [x] **Do NOT** add anything to `packages/shared/` — `SUPPORTED_LANGUAGES`, `SUPPORTED_LANGUAGE_CODES`, and `SupportedLanguageCode` already exist and are exported (`shared/languages.ts`). Importing them adds no shared change, so the "rebuild shared/dist" trap does not apply. If you somehow do touch `shared/src`, you MUST re-run `pnpm --filter shared build` or downstream typecheck reads stale `dist/`.

- [x] **Task 2 — `LanguagePicker.vue`: one searchable picker, reused by both surfaces (AC: 1, 5, 9, 10)** [DD §4.4, DD-02, DD-03, DD-07, Reka Combobox]
  - [x] New component `src/components/LanguagePicker.vue`. Props: `modelValue: string | null` (current code); Emits: `update:modelValue` with a `SupportedLanguageCode`. Build on Reka UI **Combobox** primitives (`ComboboxRoot`, `ComboboxInput`, `ComboboxContent`, `ComboboxItem`) — the same package the Switch already comes from (`reka-ui@^2.0.0`).
  - [x] **No portal (DD-03 / AC 9):** render `ComboboxContent` **without** `ComboboxPortal`. In Reka v2 the portal is opt-in — omitting it keeps the listbox inline in the shadow host (do not set `position="popper"`, which is only needed for portalled content). This is the single most important constraint; a portal escapes the shadow root and breaks styling + DD-03.
  - [x] **Manual filtering (deterministic, testable):** set `:ignore-filter="true"` on `ComboboxRoot`, bind the input text with `v-model` on `ComboboxInput` (Reka v2 removed the `searchTerm`/`filter-function` props on Root — filtering is your own), and render items from `filterLanguages(searchTerm)` (Task 1). Show the current selection's label as the resolved display value; the list shows every `SUPPORTED_LANGUAGES` label as plain text (NFR15).
  - [x] Style it from the unstyled Reka data-state attributes with a **CSS Module** in the shadow root (DD-07), matching the dark Sidebar palette (mirror the `.switchRoot`/`.switchThumb` precedent in `Sidebar.vue`). Keyboard nav/ARIA come from Reka for free.
  - [x] **Reka-in-shadow-root risk (DD §4.8 line 430):** validate the Combobox open/focus/keyboard behavior on the *real* shadow-root mount **early**. If it misbehaves across the shadow boundary, the documented fallback is a hand-rolled `position: fixed` listbox or a native `<select>` — do not fight the portal. Record whichever path you take in Completion Notes.

- [x] **Task 3 — Wire the picker into the settings panel (AC: 1, 2, 6)** [Sidebar.vue settings view, stores/settings.ts]
  - [x] In `Sidebar.vue`'s `showSettings` body (where the hover-to-pause Switch already lives), add a "Native language" row hosting `<LanguagePicker :model-value="settingsStore.nativeLanguage" @update:model-value="settingsStore.setNativeLanguage" />`.
  - [x] `settingsStore.setNativeLanguage(code)` **already** persists to `chrome.storage.local` (fire-and-forget via the repository) and updates the reactive ref — so AC 2 ("saved immediately, subsequent requests use it") is satisfied by the existing store with no new persistence code. Verify; do not re-implement persistence.
  - [x] AC 6 falls out for free: the capture `watch` in `App.vue` reads `settingsStore.nativeLanguage` live at selection time, and saved cards store their own `translation_lang` (never re-read) — so a new capture uses the new language while old cards keep theirs. **Confirm** this with the AC-6 manual check; write **no** re-translation code (explicitly out of scope, DD §4.6).

- [x] **Task 4 — `FirstRunLanguagePrompt.vue`: inline first-run modal (AC: 3, 4, 7, 9)** [UX-DR8, DD-02, DD-03, content/App.vue]
  - [x] New component `src/components/FirstRunLanguagePrompt.vue` — a small inline overlay (`position: fixed`, centered) hosting a short prompt ("Choose your language to see translations") + the shared `LanguagePicker` + a confirm action and a dismiss (× / Cancel / Esc). **Inline only — no `<Teleport>`, no Reka `DialogPortal`** (AC 9, DD-03). A plain fixed-position `<div>` shell is the low-risk choice consistent with PhraseCard; a Reka `Dialog` *without* its portal is acceptable only if its focus-trap is verified to work inside the shadow root (DD §4.8 line 430) — otherwise hand-roll.
  - [x] Emits `confirm(code: SupportedLanguageCode)` and `dismiss`. Confirm is enabled only once a language is chosen. Plain-text copy only (NFR15).

- [x] **Task 5 — Gate the capture→translate flow on the first-run prompt (AC: 3, 4, 7, 8)** [content/App.vue — the load-bearing change]
  - [x] Today `App.vue` does: `watch(selectedPhrase, (newPhrase) => { …; if (newPhrase && settingsStore.nativeLanguage) translate(...) })`. Change the `else` branch (a new phrase **with no** `nativeLanguage`) to **show the first-run prompt** instead of silently doing nothing. Add a `showFirstRun` ref; set it true on a new selection when `nativeLanguage` is null; render `<FirstRunLanguagePrompt v-if="showFirstRun && selectedPhrase" … />` inside the overlay alongside `PhraseCard` (the card is still built and shows phrase text; its translation region stays idle — AC 3).
  - [x] **On `confirm(code)`:** `settingsStore.setNativeLanguage(code)` → `showFirstRun = false` → `translate(selectedPhrase.text, code)` (use the freshly chosen `code`, not a possibly-not-yet-flushed store read). Now the card fills in normally (AC 4).
  - [x] **On `dismiss`:** `showFirstRun = false`; leave the selection/card in place (AC 7) — the user may still Save (→ `pending`, `translation_lang: null`, which 2.3's retry skips) or Dismiss the card. Do **not** clear the selection on prompt-dismiss unless the user dismisses the *card*.
  - [x] **Reset on selection change:** wherever `resetTranslation()` runs on a new/cleared selection, also reset `showFirstRun` so a stale prompt never lingers across selections (AC 7 "does not reappear for the same selection unless I make a new selection"). Re-evaluate `nativeLanguage` per selection so that once it is set (AC 8) the prompt never shows again.
  - [x] **Esc / outside-click ordering:** `App.vue` already has `onEscape` (clears selection) and `onOutsideClick`. Make sure these still behave sanely with the prompt open — pressing Esc should not both dismiss the prompt and leave a half-state. Simplest correct behavior: closing the card (Esc/outside/Dismiss) also drops `showFirstRun`. Keep the prompt inside the `say-again-ui` host so the existing outside-click test (`composedPath` includes `say-again-ui`) treats clicks within the prompt as "inside" (no accidental dismissal while typing in the picker).

- [x] **Task 6 — Tests & manual verification (AC: all)** [A-08, DD-11, T-28]
  - [x] **Unit (pure seams only — A-08):** `filter-languages.test.ts` (Task 1). If you add any non-trivial pure helper for prompt-visibility logic, unit-test it too. Vue components (`LanguagePicker.vue`, `FirstRunLanguagePrompt.vue`) and the live `App.vue` wiring are **component/DOM-coupled → manual** per A-08/DD-11 (do not add a brittle full-mount component test).
  - [x] **Settings store:** `stores/settings.test.ts` already covers `setNativeLanguage` persistence — extend only if you add behavior. Do not duplicate existing coverage.
  - [ ] **Manual (DD-11 — real shadow root + YouTube):** ← pending Lev's manual verification
    - Fresh profile / `native_language = null`: select a subtitle phrase → **first-run prompt appears**, phrase card shows the phrase with **no** translation yet, **no** `/translate` request sent (check Network) (AC 3). Pick a language + confirm → request fires in the chosen language, card fills in (AC 4).
    - Dismiss the prompt without choosing → no request, card still saveable as `pending`/null-lang (AC 7); re-select → prompt shows again for the new selection.
    - Open settings → native-language picker is searchable, type-to-filter works, only listed languages appear (AC 1), **no** network call when opening the list (AC 5).
    - Select a language in settings → next capture translates immediately with **no** prompt (AC 2, AC 8). Change to a different language → new capture uses the new language; previously-saved cards keep their original-language translation (AC 6).
    - Verify the Reka Combobox behaves inside the shadow root (open, type, arrow-key, Enter, click-select, Esc) — the DD §4.8 line-430 early check.
  - [x] **Verification gate:** `pnpm --filter extension typecheck` ✅ | `pnpm --filter extension test` ✅ | `pnpm --filter backend test` ✅ (must stay green — no backend change). Then **run the dev build and load it** to catch runtime/shadow-root errors (typecheck alone is not enough).

## Dev Notes

### What is already built (do NOT rebuild — verify & wire)
- **Settings store** (`stores/settings.ts`): `nativeLanguage = ref<string|null>(null)`, `setNativeLanguage(code)` (persists fire-and-forget + updates ref), `hydrate()`. **Complete.** 2.4 only *calls* `setNativeLanguage` from the new UI. No new store, no new action needed.
- **Settings storage** (`lib/storage/settings.ts` + `settings-repository.ts`): `local:settings` item already carries `native_language: string | null`, default `null`, with the **v2 migration already shipped** (Story 2.2). **No storage change, no new migration, no schema bump in this story.**
- **Shared language list** (`shared/languages.ts`): `SUPPORTED_LANGUAGES` (`{code,label}[]`), `SUPPORTED_LANGUAGE_CODES` (for `z.enum`), `SupportedLanguageCode`. The backend already validates `targetLang` against this same list (Story 2.1). The picker renders the **same** source → it can never offer a code the backend rejects (AC 1/10, T-16). **No shared change.**
- **Capture → translate flow** (`content/App.vue`): `watch(selectedPhrase)` already calls `resetTranslation()` then `if (newPhrase && settingsStore.nativeLanguage) translate(newPhrase.text, settingsStore.nativeLanguage as SupportedLanguageCode)`. The `null` branch already correctly sends **no** request (Story 2.2 AC 8). 2.4's job: turn that silent no-op into "show the first-run prompt," and feed the chosen language back into `translate(...)`.
- **Translation client** (`lib/translation/use-translation.ts`): `translate(text, targetLang)` / `resetTranslation()` with a stale-response token guard. Reuse as-is; call `translate` with the freshly chosen code on confirm.
- **PhraseCard** (`components/PhraseCard.vue`): renders the translation region from `translationState` (`idle`/`loading`/`done`/`error`). While the first-run prompt is open the state stays `idle`, so the card naturally shows phrase text with no translation (AC 3) — no PhraseCard change needed.
- **Settings panel** lives **inside `Sidebar.vue`** (the `showSettings` view), currently just the hover-to-pause `SwitchRoot`/`SwitchThumb`. Add the picker row here.

### The capture → first-run → translate flow (the one behavioral change)
```
select subtitle text → useSubtitleCapture sets selectedPhrase
  → watch(selectedPhrase): resetTranslation(); reset showFirstRun
      ├── nativeLanguage != null → translate(text, lang)         (unchanged; AC 8 — no prompt)
      └── nativeLanguage == null → showFirstRun = true            (NEW; AC 3 — card built, NO request)
              ├── confirm(code) → setNativeLanguage(code);
              │                   showFirstRun = false;
              │                   translate(text, code)            (AC 4 — fills in)
              └── dismiss        → showFirstRun = false            (AC 7 — card stays; no request)
```
The phrase card and the first-run prompt are **both** rendered inline in the `say-again-ui` shadow host; the prompt is the focused surface, the card sits with an idle translation region. Keep both inside the host so the existing `onOutsideClick` (`composedPath` contains `say-again-ui`) does not treat picker interaction as an outside click.

### Reka UI Combobox in the shadow root (verified against reka-ui v2 docs)
- Use `ComboboxRoot` + `ComboboxInput` + `ComboboxContent` + `ComboboxItem`. **Omit `ComboboxPortal`** → content renders inline (no `position="popper"` needed). This is what satisfies DD-03 / AC 9.
- Reka v2 **removed** `searchTerm`/`filter-function` from `ComboboxRoot`. Do your own filtering: `:ignore-filter="true"` on Root, `v-model` the input text on `ComboboxInput`, render items from `filterLanguages(searchTerm)`. (Confirmed via context7 reka-ui v2 docs — "Custom Filtering Logic in Combobox" + the migration note.)
- Reka ships **unstyled**; style via the `data-state`/`data-highlighted` attributes with a CSS Module in the shadow root (DD-07) — exactly as the existing Switch does.
- **Early shadow-root validation (DD §4.8 line 430):** Reka's Dialog/Combobox focus-trap and outside-detection across a shadow boundary is a known risk — verify on the real mount up front. Fallback per DD: hand-rolled `position: fixed` list or native `<select>`. Pick the working path; do not block the story on the portal.

### Architecture compliance (the contract)
- **No network for the language list** (AC 5, T-16, DD §4.4): the list is bundled in `shared/` and imported directly. No `GET /languages`, no fetch, no loading state. The picker works offline and at first run by construction.
- **No new browser permission** (NFR16): no network → no host permission change. `wxt.config.ts` is untouched by this story.
- **`translation_lang` fixed at capture** (DD §4.6, AC 6): changing the setting later never re-translates saved cards. The retry pass (2.3) already uses each card's stored lang. Build **no** re-translation path.
- **Shadow-root / no teleport** (DD-03, AC 9): inline `position: fixed` overlays only. No `<Teleport>`, no Reka portal.
- **XSS** (NFR15): language labels and prompt copy render with `{{ }}`/static text, never `v-html`.
- **Local-first, non-blocking** (NFR6, NFR9, T-26): `setNativeLanguage` persists fire-and-forget; the prompt must never block capture/replay — dismissing it leaves a fully usable card.

### Library / framework specifics (use what's installed; do not bump)
- **`reka-ui@^2.0.0`** — Combobox primitives (and Dialog if you choose it). Already a dependency; no install. Portal opt-in (omit it).
- **Vue `^3.5` + Pinia `^2.3`** — Composition API; CSS Modules in the shadow root (DD-07). The settings store is already a Pinia setup store.
- **`@say-again/shared` (workspace:\*)** — import `SUPPORTED_LANGUAGES` / `SupportedLanguage` / `SupportedLanguageCode`. No build needed unless you edit `shared/src` (you should not).
- **TypeScript `^5.5` strict, ESM. Vitest `^2.0`.** No new runtime deps — the picker is Reka (already in) + shared list (already in).

### Testing standards (A-08, DD-11, T-28)
- **Unit-test the pure seam** (`filterLanguages`) — list-in/list-out, ~70% target on pure logic. Mirror 2.1–2.3's "test the pure function, mock nothing real" discipline.
- **Components + live wiring are manual** (A-08: "Vue components and E2E: skipped"; DD-11: shadow-root/YouTube-DOM is manual-only). The first-run prompt appearing on real selection, the Combobox behaving across the shadow boundary, and the AC-6 mixed-language sidebar are **manual** — cover them in the Task 6 checklist.

### Project Structure Notes
Proposed new/changed files (consistent with the existing layout):
```
packages/extension/src/
  lib/languages/filter-languages.ts (+ .test.ts)   — NEW: pure filterLanguages(query)
  components/LanguagePicker.vue                     — NEW: Reka Combobox over SUPPORTED_LANGUAGES (no portal); reused by both surfaces
  components/FirstRunLanguagePrompt.vue             — NEW: inline fixed-position first-run modal hosting LanguagePicker (no teleport)
  components/Sidebar.vue                            — UPDATE: add native-language picker row to the settings (showSettings) body
  entrypoints/content/App.vue                       — UPDATE: show first-run prompt when nativeLanguage==null on selection; confirm→setNativeLanguage+translate; dismiss→close
```
No backend, no shared, no storage, no wxt.config, no new permission. Variances from DD: none — this implements DD §4.4 (searchable picker) and UX-DR7/UX-DR8 (settings + first-run prompt) as written.

### This story IS NOT (explicit out-of-scope — defer, don't build)
- **No re-translation of already-`done` cards** when the language changes (DD §4.6, AC 6) — old cards keep their `translation_lang`; the sidebar may legitimately show mixed languages.
- **No `GET /languages` / network-fetched language list / loading state** — bundled from `shared/` (T-16, AC 5). Live-syncing the list from the vendor is explicitly deferred (T-16).
- **No `/profile` settings sync, no MergeService settings push** — Epic 3 (Story 3.5/3.7). Settings stay `chrome.storage.local`-only for now (the store/repository are already shaped for Epic 3 to layer on).
- **No new storage field / migration / schema bump** — `native_language` + its v2 migration shipped in Story 2.2.
- **No backend change** — `/translate` (Story 2.1) is untouched; backend tests stay green.
- **No change to the 2.3 retry subsystem** — null-lang cards are already skipped (2.3 AC 7); once the prompt sets a language, *new* captures translate, but 2.4 does not retroactively re-language old `pending` cards.
- **No `<Teleport>` / Reka portal** anywhere (DD-03).

## References
- [Source: _bmad-output/planning-artifacts/epics.md#Story 2.4] — ACs (verbatim above), Epic 2 scope (FR27 native-language setting, FR28 first-run prompt).
- [Source: _bmad-output/planning-artifacts/epics.md#A-02 / A-18] — Reka UI primitives (language selector, first-run modal); the native-language list defined once in `shared/`, bundled, searchable autocomplete, no network.
- [Source: docs/mvp/dd.md#4.4 State (Pinia)] — Settings store; the native-language picker is a searchable autocomplete over the fixed `shared/` list, ships in the bundle, no network call, works offline and at first run, can never offer a language the backend can't translate.
- [Source: docs/mvp/dd.md#DD-02] — Reka UI for primitives: Switch, **language selector**, **first-run modal**, delete confirmation.
- [Source: docs/mvp/dd.md#DD-03] — No `<Teleport>`/portal in the shadow root; overlays render inline with `position: fixed`. Reka primitives configured with portalling disabled.
- [Source: docs/mvp/dd.md#4.6 Translation client] — `translation_lang` fixed at capture; changing native language does not re-translate saved cards (the sidebar may show a mix of languages).
- [Source: docs/mvp/dd.md#4.8 UI reference (line 430)] — validate Reka Dialog/Combobox focus-trap on the real shadow-root mount early; fall back to hand-rolled `position: fixed` / native `<select>` if it misbehaves.
- [Source: _bmad-output/planning-artifacts/epics.md#UX-DR7] — settings panel: native language (searchable autocomplete) + hover-to-pause; changes take effect immediately.
- [Source: _bmad-output/planning-artifacts/epics.md#UX-DR8] — first-run prompt: shown on first phrase selection when no native language set; appears after the card is built (phrase known) but before the translation request is sent.
- [Source: packages/shared/src/languages.ts] — `SUPPORTED_LANGUAGES`, `SUPPORTED_LANGUAGE_CODES`, `SupportedLanguageCode` — the single source for the picker and the backend validator.
- [Source: packages/extension/src/stores/settings.ts] — `nativeLanguage` ref + `setNativeLanguage(code)` (already persists) + `hydrate()`. Call from the new UI; do not rebuild.
- [Source: packages/extension/src/lib/storage/settings.ts + settings-repository.ts] — `local:settings` item with `native_language` and its shipped v2 migration; no change this story.
- [Source: packages/extension/src/entrypoints/content/App.vue] — `watch(selectedPhrase)` translate-on-selection; the `null`-language branch this story turns into the first-run prompt; `onEscape`/`onOutsideClick` and the `say-again-ui` `composedPath` guard.
- [Source: packages/extension/src/components/Sidebar.vue] — the `showSettings` settings view + the `SwitchRoot`/`SwitchThumb` Reka+CSS-Module pattern to mirror for the picker.
- [Source: packages/extension/src/components/PhraseCard.vue] — renders `translationState`; stays idle while the prompt is open (no change needed).
- [Source: packages/extension/src/lib/translation/use-translation.ts] — `translate`/`resetTranslation` with the stale-response token guard; reuse on confirm.
- [Source: docs/mvp/considerations.md#T-16] — static language list in `shared/`, no `GET /languages`; the accepted trade-off this story relies on.
- [Source: _bmad-output/implementation-artifacts/2-3-pending-translation-and-auto-retry.md] — the retry pass skips `translation_lang: null` cards (2.3 AC 7); the 2.3↔2.4 seam this story closes.
- [Source: _bmad-output/implementation-artifacts/2-2-translation-on-phrase-card.md] — the save-time snapshot + the existing `null`-language no-request path (2.2 AC 8) that this story replaces with the prompt.

## Previous Story Intelligence (Story 2.3 carry-forward)
- **Branch-per-story.** This story is on `story/2-4-native-language-settings-and-first-run-prompt` (off `mvp-code-qa`). Keep the story doc + sprint-status change + code on this branch; merge to `mvp-code-qa` only when code-review closes (that merge marks the story `done`). **Do not commit/push unless Lev explicitly asks.** (Epic-1 retro item; memory.)
- **Story 2.3 manual verification needed a *temporary* native-language mock** because no picker existed — it was added then reverted. **2.4 is what removes that need permanently.** After 2.4, manual translation testing no longer requires any mock; the first-run prompt sets the language for real. Call this out when verifying.
- **Inject/pure-seam discipline** (Epic 1 + 2.1–2.3): pull testable logic into a pure function (here `filterLanguages`) and unit-test that; leave DOM/component behavior to manual. Reviewers expect this split.
- **Run the dev build, not just typecheck** (memory: "Run build at end of dev session"): a shadow-root Combobox can typecheck clean and still fail at runtime (portal escaping, focus trap). Load the extension and exercise the prompt before declaring done.
- **No-shared-change keeps it simple:** unlike 2.1/2.2, this story should not touch `packages/shared/` at all — so the "rebuild `shared/dist` or typecheck reads stale" trap (2.2/2.3 note) does not apply here. If you find yourself editing `shared`, stop and reconsider.

## Latest tech notes
- **Reka UI v2 Combobox** (verified via context7, reka-ui v2 docs): manual filtering pattern — `ComboboxRoot :ignore-filter="true"`, `ComboboxInput v-model="searchTerm"`, items from your own `computed` filter; `searchTerm`/`filter-function` props were removed from Root in v2. `ComboboxPortal` is **opt-in** — omit it to render inline (required for the shadow root, DD-03); only set `position="popper"` when you *do* portal.
- **Reka in a shadow root**: focus-trap / outside-click detection across the shadow boundary is the known risk (DD §4.8) — validate early, fall back to a hand-rolled fixed-position list / native `<select>` if needed.

## Dev Agent Record

### Agent Model Used
claude-sonnet-4-6

### Debug Log References
None — implementation followed the story spec without significant blockers.

### Completion Notes List

- **Task 1 (filterLanguages)**: Pure function in `src/lib/languages/filter-languages.ts`. Filters `SUPPORTED_LANGUAGES` by case-insensitive substring match on both `label` and `code`. Empty/whitespace query returns the full list by identity (same object reference). 8 unit tests pass covering all spec cases.

- **Task 2 (LanguagePicker.vue)**: Built on Reka UI Combobox primitives — `ComboboxRoot`, `ComboboxInput`, `ComboboxContent`, `ComboboxItem`. `ComboboxPortal` omitted (stays inline in shadow host, AC 9 / DD-03). `ignoreFilter: true` + manual filtering via `filterLanguages(searchTerm)`. `display-value` on `ComboboxInput` shows selected language label after selection. `searchTerm` resets to `''` on open so the user sees the full list each time they open the dropdown. `ComboboxContent` uses `position: absolute; max-height: 160px; overflow-y: auto` — content stays within panel bounds (panel is 500–700px tall on typical screens; picker is near the top, so 160px dropdown fits comfortably). CSS Module with dark palette matching Sidebar.

- **Task 3 (Sidebar.vue)**: Added `<LanguagePicker>` in the settings body under a new "Native language" label/group. `settingsStore.setNativeLanguage` already persists fire-and-forget — no new persistence code. `.settingGroup` CSS class added for vertical label+picker layout.

- **Task 4 (FirstRunLanguagePrompt.vue)**: Plain fixed-position `<div>` shell — no `<Teleport>`, no Reka Dialog portal (DD-03 / AC 9). Semi-transparent backdrop dismisses on click-outside (via `@mousedown.self`). Hosts `<LanguagePicker>` with a local `selectedCode` ref. Confirm button enabled only once a language is chosen. Emits `confirm(code)` and `dismiss`. Plain text copy only (NFR15).

- **Task 5 (App.vue)**: Added `showFirstRun = ref(false)`. In `watch(selectedPhrase)`: reset `showFirstRun` first, then: if language set → translate immediately (AC 8, no regression); if no language → `showFirstRun = true` (AC 3). `onFirstRunConfirm(code)` → `setNativeLanguage(code)`, `showFirstRun = false`, `translate(text, code)` using freshly chosen code, not the store (AC 4). `onFirstRunDismiss()` → `showFirstRun = false`, card stays (AC 7). Esc/outside-click path: `clearSelection()` → `watch` fires → `showFirstRun = false` (simplest correct behavior). First-run prompt rendered inside the overlay (same shadow host as everything else), so `onOutsideClick`'s `composedPath` guard correctly treats picker interaction as "inside" — no accidental dismissal while typing.

- **Reka Combobox in shadow root**: Used the Reka Combobox path (not the hand-rolled fallback). Build succeeds cleanly; runtime behavior to be confirmed in manual verification (Task 6, DD §4.8 line-430 check).

- **No shared package changes**: `packages/shared/` untouched, so no `shared/dist` rebuild needed.

### File List
packages/extension/src/lib/languages/filter-languages.ts (NEW)
packages/extension/src/lib/languages/filter-languages.test.ts (NEW)
packages/extension/src/components/LanguagePicker.vue (NEW)
packages/extension/src/components/FirstRunLanguagePrompt.vue (NEW)
packages/extension/src/components/Sidebar.vue (MODIFIED)
packages/extension/src/entrypoints/content/App.vue (MODIFIED)
_bmad-output/implementation-artifacts/sprint-status.yaml (MODIFIED)
_bmad-output/implementation-artifacts/2-4-native-language-settings-and-first-run-prompt.md (MODIFIED)

### Review Findings

- [x] [Review][Patch] `selectedCode` ref typed `string | null` instead of `SupportedLanguageCode | null` — causes unnecessary `as SupportedLanguageCode` cast when emitting; fix: `ref<SupportedLanguageCode | null>(null)` and remove the cast [FirstRunLanguagePrompt.vue:27]
- [x] [Review][Patch] Esc while Reka Combobox dropdown is open propagates to App.vue `onEscape` → `clearSelection()`, destroying the phrase card when the user only intended to close the dropdown; fix: add `@keydown.esc.stop="onDismiss"` to the `.card` div so Esc dismisses the prompt (card stays, per AC 7) and the second Esc reaches the document listener to clear the card [FirstRunLanguagePrompt.vue:6]
- [x] [Review][Defer] Modal dialog has `aria-modal="true"` but no focus management — no `autofocus` child and no focus-trap; keyboard/AT users may miss the prompt [FirstRunLanguagePrompt.vue:6] — deferred, pre-existing
- [x] [Review][Defer] Invalid stored `nativeLanguage` (code removed from `SUPPORTED_LANGUAGES` in a future version) bypasses the first-run prompt because it is non-null, causing a silent backend `validation_failed` translation error [App.vue:~75] — deferred, pre-existing
- [x] [Review][Defer] Reka `ComboboxContent` internal portal risk — code omits `ComboboxPortal` correctly per v2 docs, but whether Reka renders inline vs. portalling internally requires manual shadow-root verification (already in Task 6 checklist, DD §4.8) [LanguagePicker.vue] — deferred, pre-existing
- [x] [Review][Defer] "Native language" `<span>` in Sidebar settings has no `aria-labelledby`/`for` association to `ComboboxInput` — screen readers cannot programmatically link the label to the input [Sidebar.vue:~40] — deferred, pre-existing

## Change Log

- 2026-06-23: Implemented story 2.4 — native language settings picker + first-run language prompt. Added `filterLanguages` pure helper + 8 unit tests; `LanguagePicker.vue` (Reka Combobox, no portal, manual filter); `FirstRunLanguagePrompt.vue` (fixed-position inline overlay); wired picker into Sidebar settings; gated App.vue capture→translate flow on first-run prompt when `nativeLanguage` is null. All 108 extension tests pass; backend 22 tests pass; typecheck clean; production build succeeds.
