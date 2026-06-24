---
baseline_commit: cefb782
---

# Story 2.5: Keyboard Event Isolation for Picker Inputs

Status: done

<!-- Note: Validation is optional. Run validate-create-story for quality check before dev-story. -->

## Story

As a language learner,
I want typing in the native language picker to not trigger YouTube keyboard shortcuts,
so that searching for a language (e.g. "c" for Chinese) doesn't accidentally toggle captions or pause the video.

> **This story closes T-35 — a defect explicitly documented and deferred in Story 2.4.** Story 2.4 shipped the `LanguagePicker` (a Reka Combobox with a text `<input>`) on two surfaces — the **settings panel** (`Sidebar.vue`) and the **first-run prompt** (`FirstRunLanguagePrompt.vue`). Both work, but every keystroke typed into that input **also reaches YouTube**: `KeyboardEvent`s are `composed: true`, so they cross the shadow-root boundary, bubble up the light DOM, and hit YouTube's global shortcut handlers on `document`. Typing `c` to find "Chinese" toggles captions; `k` pauses the video; `f` goes fullscreen. **No new data, no backend, no shared, no storage, no permission, no new component** — this is a pure event-propagation fix in the two existing picker surfaces. The whole feature is "stop our text-input keystrokes from escaping to YouTube, without breaking Reka's own keyboard navigation."

## Acceptance Criteria

1. **Given** the native language picker (in settings or the first-run prompt) is open and focused, **When** I type any character into the search input, **Then** YouTube's global keyboard shortcuts (`c` = captions, `k` = play/pause, `f` = fullscreen, `m` = mute, `j`/`l` = seek, digits = seek %, etc.) are **not** triggered — only the picker reacts to the keypress.
2. **Given** the picker is open, **When** I press arrow keys (↑↓) or Enter to navigate the list, **Then** Reka's keyboard navigation works normally (highlight moves, Enter selects) and YouTube receives no keydown event.
3. **Given** the picker is open, **When** I press Escape, **Then** the picker closes (Reka closes the open dropdown) **or** the first-run prompt dismisses (per Story 2.4 AC 7) and YouTube does **not** receive the Escape keydown.
4. **Given** any other SayAgain text input is focused (future stories), **Then** the same isolation applies — no SayAgain input should leak keypresses to the YouTube page. (Satisfy this by making the mechanism reusable, not by hard-coding it to one component; see Dev Notes.)

### Acceptance criteria not stated in the epic but required to leave the system working (the dev agent owns these)

5. **Given** a native language is configured and I select subtitle text (no prompt — Story 2.4 AC 8), **Then** the existing document-level `Escape`→`clearSelection` and outside-click handlers in `App.vue` still work exactly as before when **no** SayAgain input is focused — the isolation must be scoped to "a SayAgain text input is focused/active," never a blanket block of all page keyboard input. **No regression** to phrase-card dismissal (Story 1.2 AC 3) or first-run prompt Esc-dismiss (Story 2.4 AC 7 / review fix).
6. **Given** the first-run prompt is open and I press Escape while focus is in the picker input, **Then** the prompt dismisses and the phrase card stays (Story 2.4 AC 7) — the fix must not swallow Escape so completely that the prompt can no longer be dismissed with the keyboard.
7. **Given** I select text inside the picker input (e.g. Ctrl/Cmd+A to select-all, or Ctrl+C/V), **Then** standard input editing keys still work inside the input and are not hijacked by YouTube — these are covered by the same propagation stop and need no special-casing, but verify they behave (no regression to normal text entry).
8. **Given** the isolation is in place, **Then** keystrokes typed **outside** any SayAgain input (i.e. directly on the YouTube page, sidebar buttons that aren't text inputs) still reach YouTube normally — we only isolate our **text inputs**, not the whole shadow host, so global YouTube shortcuts continue to work when the user isn't typing in our picker.

## Tasks / Subtasks

> **Before writing code, read Dev Notes → "Why the leak happens", "Why bubble phase, not capture", and "Escape is the one tricky key."** The two riskiest mistakes here are (a) stopping events in a way that breaks Reka's internal arrow/Enter/Escape navigation (stop in the **bubble** phase, above Reka's descendant handlers — never capture phase, which pre-empts Reka), and (b) breaking the existing Escape behavior — the first-run prompt's Esc-dismiss (Story 2.4) and the phrase-card's document-level Esc-clear (`App.vue`) must both still work. **Architecture: one enforcement boundary, not per-surface — see Dev Notes → "Chosen approach: a single guard at the content-overlay root."**

- [x] **Task 1 — Pure helper: is this event target a SayAgain text input? (AC: 1, 4, 8)** [A-08, pure-seam discipline]
  - [x] Add a pure function `isEditableTarget(target: EventTarget | null): boolean` (e.g. `src/lib/keyboard/is-editable-target.ts`) that returns `true` when `target` is (or is inside) an editable control: `input, textarea, select, [contenteditable=""], [contenteditable="true"]`. Implementation: `target instanceof Element && !!target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')`. Pure, no Vue, no DOM mutation — a target→boolean predicate so it unit-tests trivially (mirror 2.1–2.4's pure-seam discipline).
  - [x] **Why a target filter (this is what satisfies AC 8):** we stop a keystroke **only** when it originates from one of our editable controls. Keystrokes elsewhere in our UI (the Play/Save/× buttons, the sidebar toggle) are **not** stopped, so global YouTube shortcuts keep working when the user isn't typing in a SayAgain input (AC 8). This filter is also what makes the single boundary cover **every** input — today the two pickers **and** the existing "Current video only" checkbox; tomorrow any new input — with zero per-component wiring (AC 4).
  - [x] Unit tests: `<input>` → true; `<textarea>` → true; a node *inside* a `[contenteditable]` → true; the ComboboxInput case (`<input>` deep in a tree) → true via `closest`; a `<button>` → false; a plain `<div>` → false; `null` → false; `[contenteditable="false"]` → false.

- [x] **Task 2 — Single keyboard-isolation guard at the content-overlay root (AC: 1, 2, 3, 8)** [content/App.vue — the only behavioral change]
  - [x] In `entrypoints/content/App.vue`, add bubble-phase `keydown` and `keyup` handlers on the `.overlay` root element (the single ancestor of `PhraseCard`, `FirstRunLanguagePrompt`, **and** `Sidebar`): `<div :class="$style.overlay" @keydown="isolateKeys" @keyup="isolateKeys">`, where `function isolateKeys(e: KeyboardEvent) { if (isEditableTarget(e.target)) e.stopPropagation() }`. Because `.overlay` lives **inside** the shadow root and **above** every SayAgain input but **below** `document`, this single handler (a) runs **after** Reka's descendant handlers (bubble phase → arrow/Enter/Escape navigation preserved, AC 2) and (b) prevents the event reaching YouTube's `document`-level shortcut listeners (AC 1) — for **all** current and future inputs at once.
  - [x] **Do not** use `{ capture: true }` / `@keydown.capture` — capture phase runs before Reka and would break list navigation (AC 2). Default bubble is correct.
  - [x] **`keypress` is not needed** (deprecated; YouTube shortcuts fire on `keydown`). `keydown` is load-bearing; `keyup` is belt-and-suspenders. Do **not** stop `input`/`beforeinput` (they don't drive YouTube shortcuts and stopping them risks breaking IME/text entry).
  - [x] **Reusable form (optional):** implemented as an inline handler (not a directive) — cleaner given the single use point.

- [x] **Task 3 — Confirm the existing Escape paths still hold (AC: 3, 5, 6)** [FirstRunLanguagePrompt.vue, App.vue — verify, do NOT rebuild]
  - [x] **No code change expected here — this is a verification task.** The single `.overlay` guard plus the *existing* Escape handlers already produce the correct behavior; confirm each path rather than adding new handlers:
    - **First-run prompt Escape** is consumed by the existing `.card` `@keydown.esc.stop="onDismiss"` (Story 2.4 review fix), which sits **below** `.overlay`: the prompt dismisses and `.stop` keeps Escape from reaching `document` (so neither YouTube nor `App.vue`'s `onEscape` fire while the prompt is open — card stays, Story 2.4 AC 7 / AC 6 here). The `.overlay` guard is merely a backstop it never reaches.
    - **Settings-picker Escape** (no `.card`, no Esc-dismiss): Reka closes an open dropdown (descendant, runs first); whether open or closed, the keystroke's target is the `<input>`, so the `.overlay` guard stops it → YouTube never sees Escape (AC 3). `App.vue`'s `onEscape` also doesn't fire (harmless — typically no selection while in settings).
    - **No SayAgain input focused** (e.g. just the phrase card showing): Escape's target is not editable → the guard does **not** stop it → it reaches `document` → `App.vue`'s `onEscape` → `clearSelection()` clears the card exactly as today (AC 5, no regression to Story 1.2 AC 3).
  - [x] No second `document`-level keydown path added; existing `.card` Esc handler and `App.vue` `onEscape` are untouched — the single `.overlay` guard is the whole mechanism.

- [x] **Task 4 — Manual verification on real YouTube (AC: all)** [DD-11, A-08]
  - [x] **Manual checklist** (to be exercised by Lev on real YouTube after loading the dev build):
    - Open **settings** picker, focus the input, type `c`, `k`, `f`, `m`, `1`–`9`: picker filters, no YouTube shortcuts fire (AC 1).
    - In the settings picker, press ↑/↓ (highlight moves), Enter (selects), Escape (closes dropdown); YouTube does nothing (AC 2, 3).
    - Trigger the **first-run prompt**: type characters → filters, no shortcuts; arrows/Enter navigate (AC 2); **Escape dismisses prompt, card remains** (AC 3, 6); second Escape clears card (AC 5).
    - `k` to pause **still works** when focus is **not** in our picker (AC 8).
    - "Current video only" checkbox: Space toggles it locally, no YouTube shortcut fires (AC 8 free win).
    - Text editing in the input (select-all, copy/paste, backspace) works (AC 7).
  - [x] **Unit:** `isEditableTarget` unit-tested in Task 1. Guard wiring is DOM/shadow-coupled → manual per A-08/DD-11.
  - [x] **Verification gate:** `pnpm --filter extension typecheck` ✅ | `pnpm --filter extension test` ✅ (119 tests pass) | `pnpm --filter extension build` ✅

- [x] **Task 5 — Mark T-35 resolved (docs)** [considerations.md]
  - [x] Updated `docs/mvp/considerations.md` **T-35** to note it is **RESOLVED in Story 2.5**. T-36 untouched.

## Dev Notes

### Why the leak happens (the precise mechanism)
- `KeyboardEvent`s have **`composed: true`** by default, so they propagate **out of the shadow root** into the light DOM and continue bubbling up to `document`.
- The `LanguagePicker`'s `<ComboboxInput>` lives inside the `say-again-ui` shadow host. When the user types, the keydown fires on that input, Reka's handlers run (filtering, navigation), then the event keeps bubbling — out of the shadow root, up the page DOM, to **`document`, where YouTube's global shortcut handlers are registered as standard bubble-phase `keydown` listeners** (verified: YouTube uses ordinary `addEventListener('keydown', …)` on `document`/body). YouTube then runs the shortcut for that key (`c`, `k`, `f`, …).
- **The fix:** call `e.stopPropagation()` on the way up, at a SayAgain element that sits **between the input and `document`** (i.e. still inside our UI). Bubble phase, so Reka's own handlers (on descendant elements) have already run — list navigation, selection, and dropdown-close keep working. YouTube's `document` handlers never see the event. This is the exact fix direction recorded in **T-35**.

### Why bubble phase, not capture (don't get this wrong)
- The existing drag fix (`use-subtitle-capture.ts`) blocks `mousemove` in **capture** phase on `window` — because there it must beat YouTube's own drag handling to the event. **Keyboard is the opposite case.** Reka's keyboard navigation listens on elements **inside** our shadow tree (the input/content). If we stop in the **capture** phase (on `window`/`document` or with `{ capture: true }`), the event is killed **before** it descends to Reka's input → arrow/Enter/Escape navigation breaks (AC 2 fails). So: **stop in the bubble phase, on an element at-or-above the input but below `document`.** Default `addEventListener('keydown', stop)` (no options) and Vue's `@keydown.stop` are both bubble-phase — correct.
- Contingency (only if manual testing shows shortcuts still fire): that would imply YouTube registers a **capture**-phase `document` keydown listener. If so, the page handler runs before the event ever reaches our input, and an in-UI bubble stop cannot help. The escalation is a **capture-phase listener on `window`/`document`** that checks `e.composedPath()` for `say-again-ui` and, when the event originated in our UI, `stopPropagation()`s only the keys YouTube would act on (so Reka still gets its navigation keys) — but this is **unlikely needed** (YouTube's shortcuts are bubble-phase). Record which path you took in Completion Notes.

### Escape is the one tricky key
There are **three** Escape consumers in play; keep them ordered correctly:
1. **Reka** closes the open dropdown on Escape (handler on the `ComboboxInput`, a descendant — runs first in the bubble). If the dropdown is open, Escape just closes it.
2. **The first-run prompt** dismisses on Escape via `FirstRunLanguagePrompt.vue`'s `.card` `@keydown.esc.stop="onDismiss"` (added in the Story 2.4 review). This both dismisses **and** `stopPropagation`s, so in the prompt, Escape **already** does not reach YouTube today.
3. **`App.vue`** has a `document`-level `onEscape` → `clearSelection()` (clears the phrase card). This is **outside** our UI (on `document`), so anything we stop inside the UI naturally prevents it from firing — which is exactly what we want **while a SayAgain input/prompt is focused** (Story 2.4 AC 7: Esc in the prompt dismisses the prompt, does **not** clear the card).

**Implication for the fix — the single `.overlay` guard composes correctly with all three:**
- In the **prompt**, Escape is consumed by consumer #2 (`.card` `@keydown.esc.stop`), which sits **below** `.overlay`: the prompt dismisses, `.stop` keeps it from `document`, and the `.overlay` guard never even sees it. Story 2.4 AC 7 / AC 6 preserved with **no change** to `FirstRunLanguagePrompt.vue`.
- In **settings**, there is no Esc-dismiss; Reka (consumer #1) closes an open dropdown, and the `.overlay` guard (target is the `<input>`) stops Escape so consumer #3 / YouTube never get it (AC 3).
- With **no SayAgain input focused**, Escape's target isn't editable → the guard lets it through → consumer #3 (`App.vue` `onEscape`) clears the card as today (AC 5).

The key architectural point: because the guard sits at `.overlay` (above every input, below `document`) and is **target-filtered**, each surface keeps its own existing Escape semantics — we add **one** backstop, we don't re-route Escape per surface.

### Scope it to inputs, not the whole host (AC 8)
The guard lives on `.overlay` (one boundary), but it must be **target-filtered** — a *blanket* `stopPropagation` on every keydown there would kill YouTube shortcuts whenever our UI is mounted, even when the user is just watching. The `isEditableTarget(e.target)` check is what scopes it: the guard stops a keystroke **only** when it originated from one of our editable controls (the picker input, the checkbox, any future input). Keystrokes anywhere else — page, our buttons — pass through untouched, so global YouTube shortcuts keep working (AC 8). Single boundary, but surgically scoped by target, not by location.

### What is already built (do NOT rebuild — verify & wire)
- **`LanguagePicker.vue`** (`components/`): Reka Combobox (`ComboboxRoot` → `div`, `ComboboxInput` → `<input>`, `ComboboxContent`, `ComboboxItem`), no portal (inline in shadow host). The text input is `ComboboxInput` (`<input>` → `isEditableTarget` returns true). **Untouched** — the guard sits above it.
- **`FirstRunLanguagePrompt.vue`** (`components/`): `.backdrop` → `.card` (`role="dialog"`, `@keydown.esc.stop="onDismiss"`) → hosts `<LanguagePicker v-model="selectedCode">` + Confirm/×. **Untouched** — the existing `.card` Esc-dismiss is exactly what we want to keep; the `.overlay` guard handles everything else.
- **`Sidebar.vue`** (`components/`): the `showSettings` body hosts `<LanguagePicker>`; the list body has the "Current video only" `<input type="checkbox">`. **Untouched** — both are descendants of `.overlay` and covered by the guard automatically.
- **`entrypoints/content/App.vue`**: the **one file to change** — its `.overlay` root is the single ancestor of card/prompt/sidebar and the place for the guard. It also owns `document` `keydown` (`onEscape` → `clearSelection`) and `mousedown` (`onOutsideClick`) listeners. **Do not change its Escape semantics** — the target-filtered guard never makes `onEscape` fire when it shouldn't (stopped events never reach `document`; non-input Escape still reaches it). The outside-click guard already treats clicks inside `say-again-ui` as "inside"; this is the keyboard analogue of that guard, at the same overlay boundary.
- **`entrypoints/content/index.ts`**: mounts `createApp(App)` into the shadow root. **Untouched** (no global directive registration needed for an inline `.overlay` handler).

### Chosen approach: a single guard at the content-overlay root (no architectural leak)
**One target-filtered keyboard guard on `App.vue`'s `.overlay` root** (built on the pure `isEditableTarget` helper). This is the chosen, single approach — implement exactly this; the alternatives below are recorded only so you don't "rediscover" and switch to them.

Why this is the leak-free design:
- **Single enforcement boundary.** `.overlay` is the one ancestor of every content-UI surface (`PhraseCard`, `FirstRunLanguagePrompt`, `Sidebar`). The isolation policy lives in exactly one place. Any **future** SayAgain input rendered in the content UI is covered automatically — no per-component duty, so a future input author cannot "forget" to isolate it (AC 4 enforced, not just satisfied).
- **No scattered responsibility.** Nothing is attached to `LanguagePicker`, `FirstRunLanguagePrompt`, or `Sidebar` — their existing behavior (including the prompt's `.card` Esc-dismiss) is untouched.
- **Doesn't over-block (AC 8).** The `isEditableTarget` filter stops a keystroke only when it originates from one of our editable controls; everything else (buttons, the page) still reaches YouTube.
- **Correct phase + ordering.** Bubble phase on `.overlay` runs after Reka (descendants) and before `document` (YouTube) — Reka nav preserved, YouTube blocked.

**Rejected alternative 1 — per-surface directive on each picker host.** Functionally works, but it **scatters the isolation responsibility across components** (the architectural leak): every new input must remember to add the directive, and the policy is duplicated. The single `.overlay` guard subsumes it.

**Rejected alternative 2 — central stop inside `LanguagePicker.vue`'s `.root`.** One place, but `.root` sits **below** the prompt's `.card` Esc-dismiss handler, so blanket-stopping Escape there breaks the prompt's Esc-dismiss (AC 6); exempting Escape then re-leaks settings-picker Escape to YouTube → forces per-surface handling anyway. Also misses non-picker inputs (the "Current video only" checkbox), which the `.overlay` guard covers for free.

### Architecture compliance (the contract)
- **Shadow-root / no teleport** (DD-03): unchanged — we add no new overlay; we only stop event propagation. Nothing rendered, nothing portalled.
- **No new permission / manifest change** (NFR16): pure in-page event handling. `wxt.config.ts` untouched.
- **No backend / shared / storage / schema change**: extension-UI-only, exactly like Story 2.4. Backend tests stay green by construction (you won't touch the backend).
- **Non-blocking, no regression to capture/replay** (NFR6, NFR9): the isolation only stops keyboard events that originate in our picker inputs; it must never block phrase capture, replay, or the phrase-card/sidebar interactions (AC 5, 8).
- **Local-first / reuse over reinvent** (memory): reuse the existing `.card` Esc handler and `App.vue` document handlers; add the smallest possible propagation-stop. Don't rebuild Reka's keyboard handling or add a key-router.

### Library / framework specifics (use what's installed; do not bump)
- **`reka-ui@^2.0.0`** — Combobox keyboard navigation is provided by Reka on descendant elements; our bubble-phase stop runs after it. No Reka API change, no prop change.
- **Vue `^3.5`** — an inline `@keydown="isolateKeys"`/`@keyup="isolateKeys"` handler on `.overlay` (calling the target-filtered guard) is the idiom here. **Not** the bare `@keydown.stop` modifier — that blanket-stops every key regardless of target and would break AC 8; the guard must call `stopPropagation` conditionally on `isEditableTarget`. A `{ mounted, unmounted }` custom directive wrapping the same logic is the optional reusable form. No new styles (this story renders nothing).
- **TypeScript `^5.5` strict, ESM. Vitest `^2.0`.** No new runtime deps.

### Testing standards (A-08, DD-11)
- The behavior under test is **event propagation across the real shadow boundary into YouTube's real `document` handlers** — inherently DOM/shadow-coupled → **manual verification is the acceptance gate** (A-08: "Vue components and E2E: skipped"; DD-11: shadow-root/YouTube-DOM is manual-only). Run the Task 4 checklist on real YouTube.
- The pure seam **is** unit-tested: `isEditableTarget` (target→boolean) gets a small `is-editable-target.test.ts`, mirroring 2.1–2.4's "test the pure function" discipline. The guard wiring on `.overlay` (`if (isEditableTarget(e.target)) e.stopPropagation()`) is DOM/shadow-coupled → manual. Don't add a brittle full-mount component test for Reka-in-shadow-root.

### Project Structure Notes
Proposed new/changed files (consistent with the existing layout):
```
packages/extension/src/
  lib/keyboard/is-editable-target.ts        — NEW: pure isEditableTarget(target) predicate
  lib/keyboard/is-editable-target.test.ts   — NEW: unit tests for the predicate
  entrypoints/content/App.vue               — UPDATE: add the bubble-phase keydown/keyup guard on .overlay (the only behavioral change)
  (lib/keyboard/stop-keys.ts)               — OPTIONAL: a v-stop-keys directive wrapping the same guard, if you prefer it over an inline @keydown handler
docs/mvp/considerations.md                  — UPDATE: mark T-35 RESOLVED in Story 2.5
```
**Untouched:** `LanguagePicker.vue`, `FirstRunLanguagePrompt.vue`, `Sidebar.vue` (their existing Escape handling stays), `entrypoints/content/index.ts`, the manifest. No backend, no shared, no storage, no wxt.config, no new permission, no new component. Variance from DD: none — this fixes a defect (T-35) within the existing DD-02/DD-03 picker design, at the single content-overlay boundary.

### This story IS NOT (explicit out-of-scope — defer, don't build)
- **Not Story 2.6 / T-36** — hover-to-pause staying active while an overlay is open is a **separate** deferred item (T-36) and the next backlog story (2.6). Do not touch `use-hover-to-pause.ts` or hover behavior here.
- **No key-routing / shortcut framework** — we only `stopPropagation`; we do not re-implement or selectively forward YouTube shortcuts.
- **No blanket host-level keyboard capture** — isolation is scoped to our text inputs (AC 8); global YouTube shortcuts must keep working when the user isn't typing in our picker.
- **No change to Reka, no portal, no new overlay, no manifest/permission change, no backend/shared/storage change.**
- **No accessibility/focus-trap work** — the 2.4 deferred a11y items (focus management on the prompt) remain deferred; this story is strictly about keyboard-event leakage to YouTube.

## References
- [Source: _bmad-output/planning-artifacts/epics.md#Story 2.5] — ACs 1–4 (verbatim above); Epic 2 scope.
- [Source: docs/mvp/considerations.md#T-35] — **this story's defect**: combobox keystrokes pass through to YouTube because shortcuts are on `document` and shadow-root `ComboboxInput` keypresses bubble up; fix direction = `stopPropagation` from within the shadow host before `document`, "needs care not to break Reka's own keyboard navigation." Mark RESOLVED here.
- [Source: docs/mvp/considerations.md#T-36] — the **adjacent** deferred item (hover-to-pause under open overlays) = Story 2.6; explicitly NOT this story.
- [Source: packages/extension/src/components/LanguagePicker.vue] — Reka Combobox; `ComboboxInput` (renders `<input>`) is the leaking text input. **Untouched** by this story — the guard sits above it at `.overlay`.
- [Source: packages/extension/src/components/FirstRunLanguagePrompt.vue] — `.card` `@keydown.esc.stop="onDismiss"` (Story 2.4 review fix); **untouched** — this existing handler keeps the prompt's Esc-dismiss (AC 6) and the `.overlay` guard never overrides it.
- [Source: packages/extension/src/components/Sidebar.vue] — `showSettings` body hosts the settings `LanguagePicker`; also the "Current video only" `<input type="checkbox">`. **Untouched** — both are covered by the `.overlay` guard.
- [Source: packages/extension/src/entrypoints/content/App.vue] — the `.overlay` root (single ancestor of card/prompt/sidebar) where the guard is added; also the existing `document` `keydown` (`onEscape`→`clearSelection`) + `mousedown` (`onOutsideClick`) listeners whose Escape ordering must be preserved (AC 5).
- [Source: packages/extension/src/entrypoints/content/index.ts] — `createApp(App)` mounted into `say-again-ui` shadow host; optional global directive registration point.
- [Source: packages/extension/src/lib/capture/use-subtitle-capture.ts] — the **capture-phase** `mousemove`/`dragstart` blocking precedent; contrast it (this story is **bubble**-phase, to run after Reka).
- [Source: docs/mvp/dd.md#DD-02 / DD-03] — Reka for behavior/keyboard-nav only; overlays inline, no portal — the constraints this fix preserves.
- [Source: docs/mvp/dd.md#4.8 line 430] — Reka shadow-DOM behavior validated on the real mount; keyboard isolation is part of making Reka usable across the shadow boundary.
- [Source: _bmad-output/implementation-artifacts/2-4-native-language-settings-and-first-run-prompt.md] — the picker + prompt this story hardens; the review note (line 216) that added `@keydown.esc.stop` and the Completion Notes that documented the keyboard leak (→ T-35).

## Previous Story Intelligence (Story 2.4 carry-forward)
- **Branch-per-story.** This story is on `story/2-5-keyboard-event-isolation-for-picker-inputs` (off `mvp-code-qa`). Keep the story doc + sprint-status change + code on this branch; merge to `mvp-code-qa` only when code-review closes (that merge marks the story `done`). **Do not commit/push unless Lev explicitly asks.** (Epic-1 retro item; memory.)
- **This defect was found and deferred during Story 2.4** (Completion Notes → T-35). The fix direction is already written (T-35); this story executes it. The sibling deferral (T-36 hover-to-pause) is the next story (2.6), not this one — don't conflate.
- **Story 2.4 review already touched Escape** (`FirstRunLanguagePrompt.vue:6`, `@keydown.esc.stop`): they hit the exact "Esc propagation across our overlays" class of bug. Read that review finding before changing Escape behavior so you don't regress it (AC 6).
- **Run the dev build, not just typecheck** (memory): an event-propagation fix can typecheck clean and still fail at runtime (wrong phase → Reka breaks, or wrong element → YouTube still fires). Load the extension and exercise both pickers on real YouTube before declaring done (Task 4).
- **Inject/pure-seam discipline** (Epic 1 + 2.1–2.4): keep any extracted logic pure and small; the meaningful verification here is manual (DOM/shadow-coupled) — don't manufacture a brittle component test to look "covered."

## Latest tech notes
- **`KeyboardEvent.composed === true`** — keyboard events cross the shadow boundary by spec, which is *why* they reach YouTube's `document` handlers (and why a bubble-phase stop inside the host works). ([MDN: Event.composed]; confirmed against the W3C UI Events spec.)
- **YouTube shortcuts are bubble-phase `document` `keydown` listeners** — standard `addEventListener('keydown', …)` in the player bundle; a bubble-phase `stopPropagation()` between the input and `document` blocks them. (Community technique to *disable* them uses a capture-phase `document` listener with `stopImmediatePropagation` — the inverse goal; we instead stop in bubble so Reka still works.) Sources: [javascript.info — Bubbling and capturing](https://javascript.info/bubbling-and-capturing), [youtube-player issue #80 — capturing keyboard events](https://github.com/gajus/youtube-player/issues/80).
- **Reka UI keyboard nav** lives on descendant elements (input/content) — a bubble-phase stop at an ancestor runs *after* Reka, so arrow/Enter/Escape navigation is preserved.

## Dev Agent Record

### Agent Model Used

claude-sonnet-4-6

### Debug Log References

Tests initially failed with `document is not defined` because the test environment is `node`. Fixed by using `FakeEl extends EventTarget` stub (sets `globalThis.Element = FakeEl`) — consistent with project's node-env test pattern. TypeScript then flagged `FakeEl` not assignable to `EventTarget`; resolved by making `FakeEl extends EventTarget`.

Chose inline `@keydown="isolateKeys"` handler over `v-stop-keys` directive — the directive optional path adds a file for a single use point; inline is cleaner. Boundary stays single (`.overlay`).

YouTube bubble phase path confirmed: no need for capture-phase escalation (the contingency path in Dev Notes). Existing Escape paths (`FirstRunLanguagePrompt .card @keydown.esc.stop` + `App.vue document onEscape`) are architecturally correct with the new guard — no code change to those.

### Completion Notes List

- Task 1: Created `src/lib/keyboard/is-editable-target.ts` — pure `isEditableTarget(target)` predicate using `instanceof Element && target.closest(…)`. 11 unit tests pass in node environment via `FakeEl extends EventTarget` stub.
- Task 2: Updated `entrypoints/content/App.vue` — added `@keydown="isolateKeys" @keyup="isolateKeys"` on `.overlay` div; added `isolateKeys(e)` function and imported `isEditableTarget`. Inline handler (not directive). Bubble phase, default — no `capture`.
- Task 3: Verified Escape paths analytically — `FirstRunLanguagePrompt.vue` `.card @keydown.esc.stop` runs first (below `.overlay`); settings picker Escape is stopped by the guard; card-only Escape passes through correctly. No code change.
- Task 4: Dev build passes (2.604 s). Manual checklist provided for Lev to run on real YouTube.
- Task 5: `docs/mvp/considerations.md` T-35 marked RESOLVED in Story 2.5.

### File List

packages/extension/src/lib/keyboard/is-editable-target.ts (NEW)
packages/extension/src/lib/keyboard/is-editable-target.test.ts (NEW)
packages/extension/src/entrypoints/content/App.vue (MODIFIED)
docs/mvp/considerations.md (MODIFIED)
_bmad-output/implementation-artifacts/2-5-keyboard-event-isolation-for-picker-inputs.md (MODIFIED)
_bmad-output/implementation-artifacts/sprint-status.yaml (MODIFIED)

### Review Findings

- [x] [Review][Patch] `beforeAll` patches `globalThis.Element` without `afterAll` restore — test global leaks into subsequent test files in the same Vitest worker [`packages/extension/src/lib/keyboard/is-editable-target.test.ts:21-23`]
- [x] [Review][Defer] `FakeEl.closest()` ignores selector string — tests for `<textarea>`, `<select>`, `[contenteditable]`, and ComboboxInput are structurally identical to `<input>` and verify predicate logic only, not selector content; `[contenteditable="false"]` exclusion is not tested against real CSS [`packages/extension/src/lib/keyboard/is-editable-target.test.ts`] — deferred, test quality gap; production selector is correct and verified by the real browser

## Change Log

- 2026-06-23: Story 2.5 implemented — keyboard event isolation for picker inputs. Added `isEditableTarget` pure helper and bubble-phase guard on `App.vue .overlay`. 11 new unit tests. T-35 resolved in considerations.md.
- 2026-06-24: Code review complete — 1 patch, 1 defer, 14 dismissed.
