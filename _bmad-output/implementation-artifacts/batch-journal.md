# Batch journal — batch/toolbar-toggle

**Opened:** 2026-08-02
**In it:** Toolbar action toggle: click the extension icon to turn SayAgain off/on on YouTube; default stays on after install

Working state for THIS batch only, and only while it is open (`DEV_RULES.md` §13.12). It is
deleted at close-out — `node scripts/batches.mjs finish` — so nothing here survives into
`main`. Anything that deserves to outlive the batch is not journal material: a decision goes
to `decision-log.md`, a debt to `deferred-work.md`, a defect that shipped to
`known-issues.md`, a requirement to `docs/`.

Keep it current as work moves. This file is what survives a lost context — if it is stale, the
batch's state exists nowhere.

## Intake (§13.3)

One source, one item: Lev's message of 2026-08-02. `prod-reports/` holds nothing new for this
batch and the extension has no public complaint channel yet.

> Today the plugin turns itself on as soon as it is installed and enabled on the extensions
> page. Lev wants the user to be able to switch it off from the browser's extensions toolbar
> instead of going back to `chrome://extensions`. Install → it starts working on YouTube by
> itself (today's flow); later the user opens the toolbar, clicks the icon, and it stops;
> clicks again and it comes back. If keeping "on by default" turns out to be impossible, the
> non-negotiable part is the toolbar switch.

Keeping "on by default" is possible — a stored flag defaulting to `true` needs no first click —
so the item carries both halves.

## Items and acceptance

Acceptance is the observable behaviour that decides *done*, written before distribution
(§13.4). "The UI" below means every visible SayAgain surface: the subtitle strip, the
control-bar pill, the cards panel and its edge tab, the capture popup, the player notices, the
first-capture hint and the review sheet.

| # | Item | Acceptance — the observable behaviour that decides it | Track |
|---|---|---|---|
| 1 | Toolbar on/off switch for SayAgain | AC T1.1 – T1.9 below | `story/toolbar-toggle` |

**AC T1.1 — on by default.** After a fresh install and enabling the extension on
`chrome://extensions`, opening a YouTube watch page shows the SayAgain UI exactly as it does
today. No toolbar click is needed to get the current behaviour.

**AC T1.2 — one click turns it off everywhere, with no reload.** With two or more YouTube tabs
open, one click on the SayAgain toolbar icon removes every piece of SayAgain UI from all of
them within one second. The video keeps playing, no page reloads, and the playback position
does not move.

**AC T1.3 — off stays off for pages opened afterwards, and the page is YouTube's again.**
While it is off, a newly opened YouTube watch page and a newly opened YouTube home page show
no SayAgain UI at all. **YouTube's own captions are visible and behave normally, and no
SayAgain stylesheet remains in the page** — not the selectable-subtitle one, and not the
native-caption hide. (Widened after the architecture stage: the original wording named only
the selectable-subtitle stylesheet, so the far worse failure — a surviving native-caption hide
leaving the user with no subtitles at all while SayAgain is off — would have passed it.)

**AC T1.4 — one click turns it back on, with no reload.** Clicking again restores the UI in
every open YouTube tab within one second, each on the surface that page deserves (strip plus
panel on a watch page, the deck tab on the home page) — and it is the surface the tab's
**current** url deserves, even if the tab was navigated several times while it was off. The
cards-panel open/closed state, the signed-in account, the settings and the saved cards are
exactly what they were. *One second is measured on a tab that has finished loading; a tab
still mid-load gets its UI when the page settles, under DD-20's existing readiness rule.*

**AC T1.5 — the toolbar shows which state it is in.** Off: the icon carries a badge reading
`OFF` and its tooltip says SayAgain is off. On: no badge, and the tooltip says it is on. The
indicator is correct immediately after the click, after a browser restart, and after the
service worker has been suspended and revived.

**AC T1.6 — the choice persists.** Off, then quit Chrome completely and reopen it: still off.
On, then quit and reopen: still on. It is one state for the whole browser profile, not per tab
and not per video.

**AC T1.7 — the icon is never dead.** Clicking it from a non-YouTube tab still flips the
state, and the open YouTube tabs react to that flip exactly as in T1.2 / T1.4.

**AC T1.8 — turning it off destroys nothing.** No sign-out, no card deleted, no setting reset.
Turning it back on shows the same account and the same cards.

**AC T1.9 — nothing else changed.** With the extension on, the full unit suite and the full
e2e suite pass, and the live-YouTube suite passes on the batch branch.

### Scope fence — what item 1 is *not*

- **No second control.** There is no on/off switch inside the in-page settings window; the
  toolbar icon is the only place this is switched.
- **No custom icon artwork.** The state indicator is the badge and the tooltip. A greyed-out
  or alternative icon image is out (see the questions below).
- **No per-site or per-tab scope.** One flag for the profile.
- **The background service worker keeps working while off.** Card sync, the outbox flush and
  translation retries continue — "off" means "no SayAgain on the YouTube page", not "the
  extension is uninstalled". Stopping them would risk already-saved work.
- **The `MAIN`-world timedtext sniffer is not in scope.** It runs at `document_start`, before
  an asynchronous storage read can answer, so making it inert while off is its own piece of
  work — invisible to the user either way (see the deferred list).

### Public interface, fixed before distribution (§13.4)

The test author writes against this and never reads the implementation (§13.6).

```ts
// packages/extension/src/lib/storage/extension-enabled.ts
export const EXTENSION_ENABLED_DEFAULT = true

// packages/extension/src/lib/storage/extension-enabled-repository.ts
// The ONLY module that imports `wxt/storage` for this item (DD §4.5). Storage item
// `local:extensionEnabled` — so the raw key a test or the e2e harness seeds is
// `extensionEnabled`, a bare boolean with no `$` metadata (the item is unversioned).
/**
 * Resolves to the stored flag, or to EXTENSION_ENABLED_DEFAULT when nothing is stored.
 * A genuine storage FAILURE is propagated, not swallowed: the two callers want
 * opposite things (the page assumes on, the badge changes nothing), so the repository
 * does not pick for them. See DD-31.
 */
export function getEnabled(): Promise<boolean>
/** Flips the flag under a serialized read-modify-write and resolves to the NEW value. */
export function toggleEnabled(): Promise<boolean>
/**
 * Fires on every change, in every extension context — including the one that wrote it.
 * Does NOT fire on subscribe, and does not fire when a value is written to what it
 * already was. Returns an unsubscribe.
 */
export function watch(cb: (enabled: boolean) => void): () => void
// NOTE: there is deliberately no `setEnabled`. `toggleEnabled` is the only writer the
// product has, and DD-28 rules that a member with no caller is dead code, not a spare.
// A unit test arranges the `false` state by calling `toggleEnabled()` from the default;
// the e2e harness seeds the raw storage key above.

// packages/extension/src/lib/toolbar/action-state.ts
export const ACTION_BADGE_OFF = 'OFF'
/** `#rrggbb`. Chrome also accepts colour names and RGBA arrays; we use hex, one form only. */
export const ACTION_BADGE_OFF_COLOR: string
export const ACTION_TITLE_ON: string
export const ACTION_TITLE_OFF: string
/** Narrow seam over `browser.action` so the state logic is unit-testable without Chrome. */
export interface ActionSurface {
  setBadgeText(details: { text: string }): Promise<void>
  setBadgeBackgroundColor(details: { color: string }): Promise<void>
  setTitle(details: { title: string }): Promise<void>
}
/**
 * Off: badge text ACTION_BADGE_OFF, background ACTION_BADGE_OFF_COLOR, title
 * ACTION_TITLE_OFF. On: badge cleared by setting the text to `''` (Chrome has no
 * "remove badge" call), title ACTION_TITLE_ON. Resolves only once all the calls it
 * makes have settled. Idempotent — it is re-applied at every worker start, which is
 * far more often than a user clicks.
 */
export function applyActionState(action: ActionSurface, enabled: boolean): Promise<void>

// packages/extension/src/lib/toolbar/enabled-gate.ts
import { type Surface } from '../youtube/surface-router'   // Surface ALREADY includes null
/** What the content script should have mounted: the page's surface, or `null` when off. */
export function targetSurface(url: string, enabled: boolean): Surface
```

Manifest (`packages/extension/wxt.config.ts`): an `action` key with **no** `default_popup`, so
`browser.action.onClicked` fires. No new permission — `action` needs none, and
`tabs.query({ url: '*://*.youtube.com/*' })` already works under the existing host permission
(the precedent is `broadcastSessionChanged` in `background.ts`).

## Out and back

Who holds what, and what came back. A returned item names the track it went home to and why.

| Track | Sent out | Returned | Reason |
|---|---|---|---|
| `story/toolbar-toggle` | 2026-08-02 — implementation (`story-dev`), cut from the batch at `8e5d203` | 2026-08-02, after the integration review | The landing-watchdog fix (`d0228d0`) calls `cancelPendingLanding()` on the entrypoint's adapter (`content/index.ts:51,191`), but the landing is armed by **`App.vue`'s** adapter (`:363`, `:966`), and `cancelLanding` is per-instance private state (`youtube-player-adapter.ts:88`). On the entrypoint's instance it is always `null`, so the call is a guaranteed no-op and the defect the track review found is still fully present. Its unit test (`youtube-player-adapter.test.ts:161-174`) arms and cancels on **one** instance, so it proves the method can cancel and cannot prove the canceller is the armer — which is exactly why this shipped. Also returned: two `COVERAGE.md` claims no test makes. **Fixed and re-merged as `1aca0bb`** — ownership moved into `land-on-moment.ts`, where the interval is created and where "one landing per document" is actually true; `cancelPendingLanding()` and the per-instance field are gone. The mandatory test (`landing-ownership.test.ts`) arms through one object and cancels through another, and was confirmed failing against the pre-fix code with `expected 120 to be +0` — 120 being the saved moment. It also closed the pre-existing gap the defect was hiding: "a new jump retires the previous one" ran on the same per-instance handle and failed whenever two jumps straddled an `App.vue` rebuild, i.e. every video-to-video jump; only `hasArrived` was covering it, by accident. |

Track progress (`story/toolbar-toggle` — **merged into the batch at `8527521`**; the branch and
its worktree are kept until close-out, because a rejected finding goes home to it, §13.9):

- `a3fcb1f` — implementation. Typecheck green in all three packages; unit suites green
  (shared 40, backend 279, extension 706); production build green with `action: {}` and no
  `default_popup` in the built manifest; the pre-existing e2e suite still 225/0.
- unit tests (`test-author`, wrote them without reading the implementation) — 118 new cases,
  extension suite now 824/0. Its finding closed the last hole in the contract: `DD-31` said two
  different things about a failed storage read, so the case could not be written at all. The
  code was already right; the decision is now written down (`6bacdca` on the batch branch).
- `3b9b6cc` — e2e (`e2e-author`). 8 new specs, suite 225 → **233 passed, 0 failed, 0 flaky**.
- review (`story-reviewer`) — two real defects found and fixed **on the track**, three debts filed:
  `d0228d0` a deck jump's landing watcher survived into the off state, so a switched-off
  extension still seeked the video and paused it; `abf7fd1` the indicator's serialized
  projection sat inside the entrypoint where no test could reach it, so the very race DD-31
  was refined for was unproven; `5de5c5d` the slowest new spec had no room for a slow harness
  teardown.
- merged into the batch as `8527521`.

On the batch branch, once for the whole batch (§13.2 duty 2):

- `pnpm -r typecheck` — green in all three packages.
- `pnpm -r test` — shared **40**, backend **279**, extension **834**. Zero failures.
- `pnpm --filter @say-again/extension e2e:build` — first run **8 failed / 225 passed (16.3m)**,
  every failure `Tearing down "context" exceeded the test timeout`, never an assertion. All
  eight pass when re-run alone (50/50 with the new spec). Clean re-run with nothing else on the
  machine: **233 passed, 0 failed (9.2m)**. The flake is pre-existing and is `DW-89` — the
  review proved it reproduces with this batch's entrypoint files reverted to the base commit.
- `e2e/live/` against real youtube.com — **4 passed, 0 failed, 0 inconclusive**. Note honestly
  what that does and does not mean: the live suite exercises the sniffer, capture from the live
  strip, and deck-jump landing through a real 75-second ad. **None of it touches the switch.**
  Green here is evidence of *no regression*, not evidence the feature works; the feature's live
  proof is Lev's manual walk.
- Production build green — `.output/chrome-mv3`, 505 kB, extension id `gpedaoooaehggconcfjgfafhpldgegma`
  (the main worktree's id, which is what dev auth is keyed to — §4.7).
- Card-limit atomicity probe **not run**: this batch does not touch the limit-enforcement path
  (`packages/backend/README.md`'s trigger list), and no backend file changed at all.
- integration review (§13.9) — **found a real defect the track review could not see**: the
  landing fix was cancelling on the wrong object. Sent home, fixed, re-merged (`1aca0bb`). It
  also fixed three documentation claims itself (`42f6872`): DD-21 still said the subtitle
  stylesheet is injected once at content-script start, which this batch made false; the
  journal's deferred table promised seven items and listed six, so `DW-86` — the one debt that
  reads as a total failure rather than a nuisance — would not have reached Lev at all.

### Second pass, after the returned fix

- `pnpm -r typecheck` — green in all three packages.
- `pnpm -r test` — shared **40**, backend **279**, extension **839** (63 files). Zero failures.
- `pnpm --filter @say-again/extension e2e:build` on the track, watched: **233 passed, 0 failed**,
  no `DW-89` teardown flake on that run. Re-run on the batch branch after the merge.
- `e2e/live/` re-run — **mandatory this time**, because the fix changed landing ownership,
  which is exactly the path the live suite's deck-jump check exercises. Three consecutive runs:
  **0 failures in all three**; the deck-jump landing and the abandoned-jump check passed every
  time. The two playback-dependent checks went `INCONCLUSIVE` ("playback never started" —
  YouTube would not start the video inside the harness's window) — twice each in runs 2 and 3,
  once in run 1. **That is not evidence against the fix, and here is why rather than a shrug:**
  in run 1 the *second* check passed outright — the strip drew from a real timedtext body and a
  drag on it opened the capture popup — which exercises the same mounting, sniffer and strip
  path the inconclusive check does. So mounting and the strip are proven working after the fix;
  what failed to happen is YouTube starting playback, which the harness correctly refuses to
  call either way (`e2e/live/README.md`).
- Full e2e on the batch branch after the second merge, run in two shards because the machine
  was busy: **shard 2/2 — 107/107 clean**, including all eight `toolbar-toggle` specs. Shard
  1/2 was run three times and failed **1, then 4, then 3** tests — a different set each time,
  and not only on teardown. All six implicated spec files then passed **40/40 together**. This
  is `DW-89`, now recorded with the wider evidence. The honest statement of AC T1.9 is
  therefore: the suite is green on this code (**233/0**, run to completion on the track after
  the fix, and **233/0** on the batch before it), and the harness is timing-fragile under
  machine load in a way that predates this batch and is filed.

Done on the batch branch itself (§13.2 duty 3, not a track):

- `c2d5639` — `DD-31` in `dd.md` (the architecture stage).
- `33b8d5f` — `UN-66` + user stories, SRS §4.18 / `AC-97`–`AC-100` / `FR41` / `A-22`, `UX-DR-23`,
  the two stale claims that the toolbar icon does nothing (`UX-DR5`, `T-45`), `DW-83`–`DW-85`.
- `5fa9628` — three id-range statements the additions left behind (`README.md` doc map,
  `dd.md` §4.8 and §4.10).
- `ff76786` — `DD-31` had cited `AC T1.4/T1.5/T1.7`, which live in **this journal** and die at
  close-out; they now cite `AC-98`/`AC-99`, and `T1.7`'s content ("clickable from any tab")
  was written into SRS §4.18 and AC-98, which it was missing.

## Questions for Lev (§13.7)

Never a block. The option already taken is part of the entry.

| Question | Option taken |
|---|---|
| How should the toolbar icon show that SayAgain is off — a grey `OFF` badge over the normal icon, or a greyed-out version of the icon itself? | The grey `OFF` badge plus a tooltip. It needs no new image assets, stays legible at every icon size, and Chrome renders it identically on all platforms. A greyed icon is the nicer look and can be added later without touching anything else. |
| The tooltip wording (it is user-facing text, so it is yours). | On: `SayAgain is on — click to turn it off on YouTube`. Off: `SayAgain is off — click to turn it on`. |
| Should turning it off also stop the background sync of already-saved cards? | No. Off means the page is clean; the sync keeps protecting work the user already did. Stopping it risks losing an unsent card. |
| When it is turned off with the cards panel open, should the panel be open again when it is turned back on? | Yes — the panel's open/closed state is left untouched, so turning it back on restores exactly the view the user left. |
| Should the Chrome Web Store listing mention the off switch? `docs/store/listing.md` describes a product with no way to switch it off, and the store review compares the listing, the privacy policy and the manifest against each other. Nothing is *wrong* today — no permission changed — but a sentence would be honest and costs nothing at review. | Left as it is. Store copy is yours to write, and a listing edit is a release with a review cycle attached (the `name`/`description` note in `wxt.config.ts` makes that explicit), so it is not something to slip in as a side effect of a code batch. |
| **Should switching SayAgain off give back a video that SayAgain itself paused?** Select a phrase → the video pauses and our popup opens → click the toolbar icon → everything of ours vanishes and the video stays paused with nothing left to explain it. One press of space fixes it. (`DW-87`.) | Left paused, and recorded rather than patched. It is arguably correct — a video paused mid-selection staying paused is a defensible reading — and the obvious one-line fix lands in code shared with **every** video-to-video navigation, where resuming could start a preview player under the cursor on a feed page. Buying a common regression to save one keypress on a rare path is a bad trade, and the switch-scoped version of the fix is a small design job rather than a line. Your call decides which. |
| Should the production manual runbook get a ninth pass for the switch? `docs/delivery/prod-manual-check.md` has eight numbered passes and none touches the toolbar, so the first production build carrying the switch would ship with the switch itself never checked against prod. | Left as it is, and raised here instead. Adding a runbook pass is a decision about what you personally verify before a release, not a repair — and the batch's own manual check-list already walks the switch end to end on the dev build. |

## Deferred (§13.8)

Nothing from the acceptance criteria may appear here.

All seven are written up in full in `deferred-work.md`; the reasons below are the short form.

| Item | Why it was deferred |
|---|---|
| `DW-87` — switching off does not hand back a pause SayAgain itself took. | Partly a product question (see the questions above), and the one-line fix lands in code shared with every video-to-video navigation. |
| `DW-88` — every mount leaks one WXT invalidation handler. | Pre-existing and already reached far more often by ordinary navigation than by this switch; the fix belongs to the shared mount path. |
| `DW-89` — the e2e harness fails tests on context teardown, non-deterministically. | Pre-existing — proved by reproducing it with this batch's files reverted to the base commit. It is a harness leak, not a slow machine, and fixing it is not this batch's work. |
| `DW-83` — make the `MAIN`-world timedtext sniffer inert while SayAgain is off (it still patches `fetch`/`XHR` on youtube.com). | Outside the item's fence and invisible to the user: while off the sniffer only passes calls through and buffers subtitle payloads for a listener that is not there. Doing it properly needs a synchronous answer at `document_start`, which storage cannot give — a design question of its own, not a line in this item. |
| `DW-84` — nothing automated proves that a *physical* toolbar click reaches `onClicked`. | Playwright cannot click browser chrome, and `chrome.action.onClicked.dispatch` is an internal binding rather than the extension API — a test built on it would one day stop matching the real click without failing. Covered instead by a manual step plus an assertion on the built manifest. |
| `DW-85` — a greyed-out variant of the toolbar icon. | Cosmetic, and it depends on Lev's answer to the first question above. The badge and tooltip already satisfy AC T1.5. |
| `DW-86` — a Firefox build would die on `browser.action`, and it would take the whole background script down with it. | Latent, and nothing is broken today: the repo builds `chrome-mv3` only. Recorded because `dd.md` §1 promises Firefox builds from one codebase, so on the day someone cuts one the failure would present as a total collapse (no card sync, no auth) rather than as one missing feature. Read together with `DW-9`, which already gates a Firefox release. |
