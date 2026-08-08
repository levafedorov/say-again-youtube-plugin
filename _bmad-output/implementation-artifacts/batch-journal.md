# Batch journal — batch/fresh-install

**Opened:** 2026-08-06
**In it:** What a brand-new install looks like: the bundled icon is still the old one, an outdated Chrome shows a security banner, and the extension does nothing in tabs that were already open

Working state for THIS batch only, and only while it is open (`DEV_RULES.md` §13.12). It is
deleted at close-out — `node scripts/batches.mjs finish` — so nothing here survives into
`main`. Anything that deserves to outlive the batch is not journal material: a decision goes
to `decision-log.md`, a debt to `deferred-work.md`, a defect that shipped to
`known-issues.md`, a requirement to `docs/`.

Keep it current as work moves. This file is what survives a lost context — if it is stale, the
batch's state exists nowhere.

## Intake (§13.3)

Lev's message in session, 2026-08-06. `prod-reports/` holds no version folder — nothing there
to read. No user complaints yet.

Three items, and they are one thread: **every one of them is only visible to somebody
installing SayAgain for the first time**, which is the one path nobody on this project walks.

## Items and acceptance

| # | Item | Acceptance — the observable behaviour that decides it | Track |
|---|---|---|---|
| **item A1** | The bundled icon is still the old `SA` mark | Loading the built extension shows the SAME artwork Chrome Web Store shows on the listing — a black rounded square with the white double-`S` — in all four places Chrome draws an icon: the toolbar, the puzzle-piece menu, the `chrome://extensions` card, and the store listing. `packages/extension/src/public/icon/128.png` is **byte-identical** to `docs/store/icon-128.png`, and 16/32/48 are downscales of the same artwork at exactly 16×16, 32×32, 48×48. An automated check asserts the 128 equality and the three dimensions, so the store icon and the bundled icon can never drift apart again. | `fix/store-icon` |
| **item B1** | The extension installs on a Chrome too old to run it, and then silently does nothing | The manifest declares a Chrome floor, and the floor is **derived from the APIs the bundle actually uses** rather than picked: `content_scripts[].world: "MAIN"` needs Chrome 111. On a Chrome below the floor the store shows *Not compatible* in place of the Install button, so nobody can reach the state where SayAgain is installed and inert. `wxt.config.test.ts` asserts the key is present in BOTH browser manifests and that its value matches the documented floor, with the reason named in the test so a later bump has to state a new one. | `fix/fresh-install-activation` |
| **item B2** | The security banner on the outdated-Chrome laptop | **Not code, and deliberately so.** The banner is not identifiable from its description (Lev, 2026-08-06: «что-то типа не соответствует новым нормам безопасности»; absent on his own machine; the laptop ran an outdated Chrome). Chrome's only banner family with that wording is the **Manifest V2 deprecation** notice, which cannot be about SayAgain — the published bundle is `manifest_version: 3`, asserted by `build-targets.acceptance.test.ts`. Acceptance is therefore a **check-list step that identifies the banner's owner**: on that laptop, `chrome://extensions` → which card the banner sits on, and `chrome://settings/help` → the exact version. If it turns out to sit on SayAgain's own card, this item comes back as the first item of the next batch with a screenshot. | check-list only |
| **item C1** | Installed, the switch reads ON, and nothing happens until the page is reloaded | Install (or update) the extension with a YouTube video already open in another tab, then switch to that tab **without reloading it**: the subtitle strip and the deck tab appear and a phrase can be captured — the same as on a freshly-opened video. Achieved by the worker injecting the content scripts into the YouTube tabs that are already open, MAIN-world sniffer first. Exactly ONE SayAgain UI is present afterwards — an update must not leave the old shadow host beside the new one. A tab that is not YouTube is untouched. A tab still **loading** is left for the browser to serve declaratively. The default of the switch does **not** change: it stays ON (see Q4). | `fix/fresh-install-activation` |
| **item C1-b** | **Added 2026-08-07, at the checkpoint, by Lev — and it is item C1 read to its end rather than a fourth item.** Turning the extension off and back on from its card in `chrome://extensions` also left an already-open tab dead until a reload. Lev's ground for commissioning it: C1's own problem statement is *"enabled and nothing works until a reload"*, and the card's toggle is a form of **enabled**. | Turn SayAgain **off** and then **on** from its card in `chrome://extensions`, with a YouTube video open in another tab, and return to that tab **without reloading it**: the strip and the deck tab come back and a phrase can be captured. Measured, not assumed, that this needs a new trigger at all: **re-enabling fires no `onInstalled` event of any kind**. Achieved without a new permission and without injecting on every worker start — the browser gives each *enable session* its own `session:` storage, so the first worker start that finds no claim in it activates the open tabs and claims it, and every later revival within that session finds the claim and declines. **Both** entry points stay live (see the acceptance note below). Exactly one UI afterwards, as above. A browser restart is a no-op, and that is measured rather than argued. | `fix/fresh-install-activation` |

**Acceptance note for `item C1-b`, stated because the order was unusual.** §13.4 requires acceptance before implementation. Here Lev commissioned the item *at the checkpoint*, so the code existed before this row did — and the row was written before the **tests**, which is what the rule actually protects: the test author still works from acceptance rather than from the diff. Saying so is cheaper than pretending the sequence was ordinary.

**Why both triggers and not the elegant one.** A single claim-based path would be tidier, and it was rejected on one measured gap: whether the browser clears that session storage on an **update** is **documented and could not be measured** on a side-loaded build. If the documentation is right, the claim is absent on an update and the first worker start does the work; if it is wrong, the claim is found and the work is skipped — silently regressing the *core* case of item C1. Keeping `onInstalled` as a second entry point makes the feature correct under either reading, with exactly one run in both. That is not belt-and-braces for its own sake; it is refusing to bet the original defect on an unverified sentence.
| **item C2** | The answer to Lev's question, in writing | The explanation lands in the docs, not only in a chat message: why a reload was needed (Chrome injects `content_scripts` only into pages loaded AFTER the install), and why an off-by-default switch would have fixed nothing — the only thing in a page that reacts to the flag is the content script's own storage watch, which does not exist in a tab that never received one. | `fix/fresh-install-activation` |

### Public interface, fixed before distribution (§13.4)

`item C1` — a new module, so the test author has something to write against. Wiring stays in
`background.ts`; the decision lives behind an injected seam, exactly as `drain.ts`,
`uninstall-url.ts` and `action-projection.ts` already do, because nothing inside that
entrypoint is reachable by a test.

```ts
// packages/extension/src/lib/install/activate-open-tabs.ts

/** One content script as the manifest declares it — read from the manifest, never hardcoded,
 *  so a WXT output rename fails the unit test instead of silently injecting nothing. */
export interface DeclaredContentScript {
  js?: string[]
  matches?: string[]
  world?: 'MAIN' | 'ISOLATED'
}

export interface ActivateOpenTabsDeps {
  getContentScripts: () => DeclaredContentScript[]
  /** `status` widened into the contract on 2026-08-07, after the integration run: a tab that has
   *  not finished loading must NOT be injected into, because Chrome serves it declaratively and a
   *  same-task double injection annihilates BOTH instances (DD-34). Ungated on both engines —
   *  `tabs` is not required and must not be taken, it carries a user-facing warning. */
  queryTabs: (urlPatterns: string[]) => Promise<Array<{ id?: number; status?: string }>>
  injectScript: (opts: {
    tabId: number
    files: string[]
    world: 'MAIN' | 'ISOLATED'
  }) => Promise<void>
  /** Per-tab failure is normal and never fatal — a tab may close mid-injection. */
  onError: (err: unknown, tabId: number | undefined) => void
}

export interface ActivateOpenTabsResult {
  tabsSeen: number
  tabsActivated: number
  tabsFailed: number
}

/** Injects every declared content script into every already-open matching tab, MAIN world
 *  before ISOLATED, and never rejects. */
export function activateOpenTabs(deps: ActivateOpenTabsDeps): Promise<ActivateOpenTabsResult>
```

Manifest additions (`item B1`, `item C1`), both browsers:

```
permissions:            [..., 'scripting']      // no permission warning → an update is NOT
                                                // disabled pending user approval
minimum_chrome_version: '111'                   // content_scripts[].world: 'MAIN'
```

## Out and back

Who holds what, and what came back. A returned item names the track it went home to and why.

| Track | Sent out | Returned | Reason |
|---|---|---|---|
| `fix/store-icon` | item A1 — **done, reviewed, approved, merged into the batch** (`a1ff404` icons, `033b3eb` tests, `68c0074` review fix) | — | never returned |
| `fix/fresh-install-activation` | items B1 + C1 + C2 — implementation, sniffer guard, 30 unit tests, e2e spec, review fixes, same-matches tripwire, loading-tab filter (`3d1f907`). Reviewed and approved. | **item C1, sent home a second time — by the integration run, which is the only place this was visible** | The injection went into **every** matching tab, including one that had not finished loading. Chrome serves such a tab declaratively, so ours landed on top — and the consequence is not a duplicate. WXT's `ContentScriptContext` recognises its own start message **by position** (`ignoreFirstEvent: true`), so two instances constructed in the **same task** mutually annihilate: instance 2 eats instance 1's message as *mine*, then reads its own as *newer* and invalidates itself, having already invalidated instance 1. **The tab is left with no interface at all** — the very defect item C1 exists to remove. Evidence: 6 e2e failures, then 5, then `settle.spec.ts` 3 of 3, all `say-again-ui` **absent**, never a teardown timeout. Fixed by injecting only into `status === 'complete'` (or absent) tabs. `settle.spec.ts` then passed 3 of 3, full suite **248/0**. | **item C1, sent home once** | The implementation found that DD-34's safety claim covers the isolated app and **not** the `MAIN`-world sniffer: on an *update* the sniffer is the page's own JavaScript, survives, registers nothing on `onInvalidated`, and a second copy wraps the first. Duplicate transcript messages are harmless; two separate `autoEnableInFlight` guards are not — both instances answer one `request-auto-captions` and two caption toggle loops flicker YouTube's CC button. **A defect item C1 itself introduces, so not deferrable** (§13.8) and fixed inside the item, not registered as debt. Surface extended by the orchestrator to `src/entrypoints/timedtext-sniffer.content.ts` for that one guard. |

**Corrected on the batch branch, not in a track** (`22e6276`), because both are shared documents
(§13.2) and both were measured false by the implementation rather than argued:
- **DD-34** claimed WXT's invalidation handshake makes a double injection safe. It does — for the
  isolated app only. The sniffer paragraph is new, and states why a `window` marker is *not* the
  ping guard the same entry refuses: no channel, therefore no false negative.
- **DD-35** predicted `addons-linter` would emit `MANIFEST_FIELD_UNSUPPORTED` for
  `minimum_chrome_version` and left it to be confirmed. Confirmed, and wrong in the safe
  direction: **no diagnostic at all, `pnpm lint:firefox` exits 0**. The conclusion (no Firefox
  branch is earned) is unchanged and now rests on a measurement.

**The returned guard, closed and measured rather than argued** (`64d6f1b`). `window.__sayAgainSnifferProtocol`
holds a protocol revision, so presence is the guard and the value is the version: a sniffer speaking a
*different* protocol installs itself instead of deferring, and forgetting to bump the revision degrades to
the plain one-wins guard rather than to something worse. Measured against the **real built bundle** in
`node:vm`: guard removed and injected twice → **6** message listeners (the defect, two competing
`request-auto-captions` handlers); guard present → **3**, whether injected twice or four times; and a page
already holding revision `/0` gets **replaced**, not deferred. Also verified the guard survives
minification as the first statement of `main()`. Established, not assumed, that the surviving old copy is
safe: a grep for `browser.` / `chrome.` / `import` / `ctx` over the whole file returns **one hit and it is a
comment** — this entrypoint has no extension-context dependency at all, so WXT's invalidation of it is
inert and the survivor is a complete working sniffer, not a cripple. Named limit: the marker is stamped
unconditionally, so a *downgrade* (a `/2` page then injected with `/1`) installs alongside.

**Commissioned to `e2e-author`, because DD-34 names it explicitly:** the guarantee that an update leaves
exactly one UI is **WXT's invalidation handshake**, not our code, and no WXT type promises it. DD-34
rejected a DOM sweep on the merits — a sweep removes the shadow host without the Vue teardown, and that
teardown is what removes `RollingSubtitles`' page-level `<style>` elements, leaving YouTube's own captions
hidden with nothing of ours drawing them — and accepted the internal dependency *on the condition that a
test answer it instead of a comment*. That spec is that condition being met.

**DD-34's condition is met, and the mutation that proves it is the interesting one.** The e2e spec
(`e2e/install-activation.spec.ts`) drives the real `chrome.scripting.executeScript` from the worker with
the manifest's own file list. Rebuilding the bundle with `onRemove(app){app?.unmount()}` gutted — the DOM
sweep DD-34 rejected — left the **host count assertion passing** and failed the orphaned-style assertion
instead: `sayagain-hide-native-captions` expected 0, received 1. That is exactly the failure a
counting-only spec would have slept through, and it is why the spec asserts on YouTube's own captions
coming back rather than merely on there being one host. Two further mutations bite: severing WXT's
handshake in the built bundle → 2 hosts; removing the sniffer marker → 2 `timedtext-body` messages for one
response. A fourth attempt is recorded as **not** clean rather than claimed: reassigning `ui.remove` in
`content/index.ts` changes nothing, because WXT registers its own internal closure with
`ctx.onInvalidated` — which is why the mutations had to be made in the built bundle.

**Commissioned after the implementation flagged that nobody held them:** the three built-manifest
assertions DD-34 assigns — `content_scripts` exists, **exactly one** entry declares
`world: "MAIN"`, and every `js` path named there is a file present in the output. They guard a
WXT output rename, which the injected seam structurally cannot see. Given to `test-author`; the
implementation was right to leave them rather than test its own work (§13.6).

**Hazard passed to `fix/store-icon`'s test author before it could bite:** `vitest.config.ts`
collects `src/**/*.test.ts`, and `src/public/` is copied into the built extension verbatim — so
a test placed beside the icons would both run AND ship inside the store package. The test goes
beside `src/build-targets.acceptance.test.ts` instead.

**`fix/store-icon` notes.** 128 is a byte copy of `docs/store/icon-128.png` (a re-encode would
never be byte-equal and would defeat the drift check); 16/32/48 are independent downscales of
the 534×534 source with alpha preserved. `docs/store/listing.md` carried two claims that were
already false before this batch — the master called 1024×1024 when it is 534×534, and a claim
that the store icon is padded and therefore not the shipped 128, when every file measures
full-bleed. Corrected in the same track (§7.2).

**Environment fact the whole batch needs.** The machine's active Node is v14 and cannot run
this repo (`wt.mjs` crashes on `String.replaceAll`); `nvm use` needs elevation and silently
does nothing. Every shell call must prefix `$env:PATH = "$env:APPDATA\nvm\v24.4.1;$env:PATH"`
in the SAME call. Also: `@say-again/shared` is consumed as built `dist/`, so a fresh worktree
needs `pnpm --filter @say-again/shared build` once before the extension will build.

## Questions for Lev (§13.7)

Never a block. The option already taken is part of the entry.

| Question | Option taken |
|---|---|
| **Q1 (item A1, visual).** The four bundled icons are regenerated from `docs/store/icon-source.png` — the artwork already in the store. At 16×16 a black rounded square with a white double-`S` is where it will be judged: the toolbar draws it that small, and it may read as a dark blob rather than a letter. | The store artwork is used unchanged, all four sizes derived from the one source. If the 16px reads badly, the fix is a separate simplified glyph for 16/32 — a drawing decision, not this batch's. |
| **Q2 (item B1, reach).** `minimum_chrome_version: '111'` means a Chrome older than 111 (March 2023) shows *Not compatible* instead of Install, and an existing user on such a Chrome **silently stops receiving updates**. | Pinned anyway. Below 111 the MAIN-world sniffer never runs, so the extension installs and does nothing at all — which is worse than being told it is not compatible. |
| **Q3 (item B2, diagnosis).** The banner cannot be identified from its description, and Lev does not have the exact text either. | Not guessed at. The real defect the old laptop exposed is fixed (Q2), and the check-list carries a 30-second step that names the banner's owner. If it is ours, it opens the next batch. |
| **Q4 (item C1, what the user sees).** Lev asked whether the switch should default to OFF so that switching it on manually would start the extension without a reload. | The default stays ON. Off-by-default fixes nothing — the flag's only listener inside a page is the content script's own storage watch, and a tab that never received a content script has no watch to hear the flip. It would cost every new user a discovery step and still need the reload. |
| **Q5 (item A1, visual — reached independently by the architecture stage, and it agrees with the track).** `docs/store/listing.md` said the store icon carries Google's recommended 16 px transparent padding (96×96 art in a 128×128 canvas) while the shipped icons stay full-bleed — which, read as written, forbids exactly what A1's acceptance asks for. Measured from the PNG pixels rather than from the prose: **`icon-128.png` has no padding at all**, its opaque bounding box is the full 128×128, identical in shape to the bundled `icon/128.png`. | **A1's byte-identity acceptance stands unchanged**, and the doc correction stays in `fix/store-icon` where it already is (not duplicated on the batch branch — one writer per hunk). Google's padding guidance is knowingly not followed. If Lev wants the store icon re-cut with the inset, that is a drawing decision and the check then becomes *same artwork, different canvas* rather than byte-identity. Nothing in `docs/store/` was re-cut here. |
| **Q6 (item B1, what the user is told — the other side of Q2).** A user who already has SayAgain on a Chrome older than 111 stops receiving updates the moment the floor is declared, **silently**, and we have no channel to them: no mailing list, no in-page notice (the content script is precisely what does not load), and the store page they would visit now says *Not compatible*. The only surface they can still read is the listing's **detailed description**. | Nothing added to the description in this batch. The floor is the fix and the strand is its cost (`considerations.md` T-73); a sentence aimed at people who cannot act on it, sitting permanently at the top of a page every prospective user reads, looked like the worse trade. Where such a line would go is recorded in `docs/store/listing.md` §6 so the option is one edit away. |
| **Q7 (item C1, what the user sees — a limit, not a choice).** On a tab activated mid-**ad**, the deck and capture-from-native-captions are there at once but the **subtitle strip is not**: the caption auto-enable deliberately holds off for the whole ad (up to ~120 s; a measured pre-roll ran 75 s — DD-16). So "within a couple of seconds" holds for a tab on the video and not for a tab on a pre-roll. | Accepted as-is and named in DD-34 rather than engineered around. Touching captions during an ad strands the real video on the ad's language and flickers the CC button — a worse, visible defect than a strip that arrives when the ad ends. |

## Second checkpoint — the numbers after the rejection (§13.9)

Lev rejected the first checkpoint: the card's on/off toggle left an already-open tab dead.
`item C1-b` was commissioned, item C1 went home **three more times**, and everything below was
re-earned on the merged batch branch in the main worktree.

| Gate | Result |
|---|---|
| `pnpm -r typecheck` | shared / backend / extension — all `Done` |
| `pnpm -r test` | shared **40** · backend **501** · extension **1463 passed, 0 skipped** (95 files) |
| `pnpm test:scripts` | **144 pass, 0 fail** |
| `pnpm lint:firefox` | exit **0** — 0 errors, 0 notices, **4 warnings, all pre-existing** |
| Chrome / Firefox builds / Firefox archive | clean |
| `pnpm --filter @say-again/extension e2e:build` | **248 passed, 0 failed**, 8.8 m |
| **`e2e/live/` on real youtube.com** | **4 passed, 0 failed, 0 inconclusive** — strip drew from a real `/api/timedtext` body, and the deck jump landed straight through a **real ad** (`ad=true` at the 15 s mark) |
| `journal-local-ids`, `sprint-index --check`, `batches check` | clean |

**The extension count moved 1403 → 1463: sixty new checks, and every one of them was written
from the acceptance by an agent that had not read the code.** They turned **8 red** against the
first implementation of the re-enable trigger — the claim failing *closed* on a read (the exact
inversion of the rule this batch had already settled for an absent tab `status`), a storage
failure escaping as an unhandled rejection out of a lifecycle listener with nothing above it,
and the grace delay left in `background.ts`, the one file the whole seam exists to keep
decisions out of.

**Five findings came from stages that had not written the code. None came from the author.**
Two from the integration review, three from the test stage, and six more from the review of the
late addition — of which the sharpest was the sentence Lev had disproved **by hand** still
sitting in `background.ts`, twenty-five lines above the trigger that exists because it is false.
A reader would reasonably have concluded the second entry point was redundant and deleted it,
putting the product back at the rejected checkpoint. **Its mechanical cause was the
orchestrator's**: the daily forward-merge (§13.10.4) was never once done, so the track sat 30
commits behind and its author read the retracted claim out of its own branch's copy of DD-34.

**`DD-34` was corrected seven times in this batch, every time against a measurement** — the
handshake's safety, the `addons-linter` prediction, the Firefox cost, the derivation of the
floor, the ordering rule's mechanism, the trigger itself, and the failed-write cost. That count
is the batch's real finding, and it belongs in `decision-log.md` rather than here.

## The combination, tested once here (§13.2)

Both tracks merged with no conflict. Run on `batch/fresh-install`, in the **main worktree**,
after building `shared`, both browser targets **and** the Firefox archive — the last one
deliberately, because it is what turns the one habitually-skipped check into a real result.

| Gate | Result |
|---|---|
| `pnpm -r typecheck` | shared / backend / extension — all `Done`, no errors |
| `pnpm -r test` — shared | 2 files, **40 passed** |
| `pnpm -r test` — backend | 26 files, **501 passed** |
| `pnpm -r test` — extension | 93 files, **1394 passed, 0 skipped** |
| `pnpm test:scripts` | **144 pass, 0 fail** |
| `pnpm lint:firefox` | exit **0** — 0 errors, 0 notices, **4 warnings, all pre-existing** (2× `strict_min_version` vs `data_collection_permissions`, 2× `innerHTML`). Nothing about `minimum_chrome_version` or `scripting`. |
| Chrome build / Firefox build / Firefox archive | all clean |
| `node scripts/sprint-index.mjs --check` | up to date |
| `node scripts/journal-local-ids.mjs` | **none outside the journal** — see below |
| `pnpm --filter @say-again/extension e2e:build` | **248 passed, 0 failed**, 10.0 m — and after the third (comments-only) merge, **247 passed, 1 teardown timeout**; see below |
| **`e2e/live/` on real youtube.com** | **4 passed, 0 failed, 0 inconclusive** (third pass — see below) |

**The one failure on the last run is `DW-119`'s shape, and it was checked rather than waved
through.** `review-player.spec.ts:214` failed with `Tearing down "context" exceeded the test
timeout of 90000ms` — the ceiling exhausted on **closing the browser**, after the test body, never
on an assertion. Three things establish the reading, all of them measured: the whole run took
**35.2 minutes against 10.0** for the identical suite earlier, on a machine with 3.3 GB free and 31
node processes; that spec file alone passes **14 of 14**; and the third merge — comments plus one
`continue` in a *different* spec — does not touch it at all. This is exactly the discrimination the
integration review insisted on and `DW-119` exists to remove: an assertion failure means the
product misbehaved, a teardown timeout means the machine could not close Chromium, and today only
the shape tells them apart.

**The e2e number is the one that had to be re-earned, and it is why item C1 went home a second
time.** The runs that exposed the loading-tab race were **6 failed**, then **5 failed**, then
`settle.spec.ts` failing 3 times out of 3 on its own. Every failure was `say-again-ui` **absent** —
never a teardown timeout, which is what told them apart from `DW-119`'s load noise. After the fix:
248/0, with nothing skipped and nothing flaky.

**The live run, in full, because it is the only evidence the modified sniffer works on the real
thing.** First pass: 3 passed, **1 INCONCLUSIVE** — the capture check reported `playback never
started (currentTime 4.59 → 1.24)`, i.e. YouTube restarted the video under it. Re-running that
check alone made *both* of its cases inconclusive for the same reason. The third attempt, the
whole suite again: **4/4, nothing inconclusive.** This is exactly the third outcome `e2e/live/`
exists to have — not a failure, and the honest response is to re-run rather than to argue
(`CLAUDE.md`). What the green pass actually proves, and no other gate can:
- the strip drew from a **real** `/api/timedtext` body delivered in three parts, 6741 + 8325 +
  32623 bytes — so the sniffer's `fetch` replacement is still catching YouTube's own request after
  the idempotence marker was added to the top of `main()`;
- a phrase dragged on that live strip opened the capture popup;
- the deck jump landed on the saved moment **straight through a real ad** (`ad=true` at the 15 s
  mark, then held paused at 120 s);
- an abandoned jump did not yank the viewer later.

**Zero skipped, and that is the point of running it here rather than trusting a track's number.**
Every track run reported `1 skipped` — the conditional Firefox-archive check in
`build-targets.acceptance.test.ts`, which reports *no evidence* rather than passing when
`.output` holds no archive. Building the archive first turned it into a real assertion. It is
also the local proof of what `DW-116` describes: these checks do not lie about a missing
artifact, they simply never get one in CI.

**Five journal-local citations were found and translated before close-out.** `item A1` / `item C1`
appeared in four test files and in `DW-116`'s own text. The journal is deleted at close-out
(§13.12), so each would have become a pointer to nothing — the failure §12.1 records having
already happened in four batches, 219 citations in one. Each is now the permanent id it meant
(`AC-111`, `DD-34`, `DD-31`) or plain words. `scripts/batches.mjs finish` would have refused the
close-out otherwise, which is the guard doing exactly its job.

## Raw material for the manual check-list (§13.9)

Collected as the tracks surface it, so the check-list at the checkpoint is assembled rather
than remembered. Each line is something **no automated test in this repo can prove**, with the
reason it cannot — a check-list step whose reason is "just to be safe" is the one Lev learns to
skip.

| What Lev must look at | Why no test can do it |
|---|---|
| The icon is **not faded**: a saturated black square with a crisp white glyph, not a pale ghost and not grey-on-grey | The review measured this hole rather than guessing at it: the shape check is a correlation, which is by construction blind to absolute level — the same file at 10 %, 25 %, 40 % and 60 % opacity all score an identical `0.9968` and pass. And the obvious patch does not work: a legitimate re-export through a linear-light resizer moves mean brightness to 0.62× and a gamma mistake to 1.61×, a spread that **encloses** the faded range (0.11–0.64), so any brightness band either misses the fault or fails an honest re-export. A mean-alpha band would separate cleanly but misses grey-on-grey, which is the second-likeliest form of the same fault — and a check that closes half a case while looking like it closed the case is worse than naming it. The measurement is recorded in the test's own comments so nobody spends a day rediscovering it. |
| The icon actually shown on the Chrome Web Store **listing page** | The store serves the icon uploaded through the developer dashboard, not one from this repo. Byte-equality with `docs/store/icon-128.png` proves the bundle matches what we put in `docs/` — it says nothing about what is loaded in the dashboard. If a third image sits there, the whole icon suite is green while the two still differ. |
| The icon in all three browser-drawn places: toolbar, puzzle-piece menu, `chrome://extensions` card — **on both the light and the dark Chrome theme** | The toolbar is browser chrome, not page DOM, so Playwright cannot see it (which is why no e2e spec was written for it — it would be a green run proving nothing). The dark-theme half matters specifically: the artwork is a **black** rounded square, and Chrome's dark toolbar is near-black, so the icon may vanish into its background even where the white glyph survives. |
| Whether the double-`S` is legible at 16×16 (Q1) | No test knows what is drawn. Measured and reported as **not legible** by both the implementation and the test stage; recorded as a drawing decision for Lev, not a defect to fix here. |
| **item B2** — on the outdated-Chrome laptop: `chrome://extensions` → which card the banner sits on; `chrome://settings/help` → the exact version | The banner is browser chrome on a machine this repo cannot reach, and the whole item is a diagnosis rather than a change. |
| **Firefox, installed while a YouTube tab is already open and finished loading.** Build the Firefox target, open a video in Firefox, let it load, **then** install the add-on, then return to the tab. Expect exactly one interface. Watch for **two different bad outcomes**: two interfaces is bad but obvious; **none at all** is the defect this batch caught twice, and it looks identical to "the add-on did not install". Repeat 3–4 times — the outcome depends on machine load, so one green attempt proves nothing. | `DW-123`. On Gecko two instances in one document are the *standard* case of every install, and the loading-tab filter cannot help because such a tab reports `complete`. `e2e/firefox/` installs the add-on and only *then* opens a page, so it lands in the benign order by construction and cannot see this. Nothing has measured it. |
| **Chrome, a tab caught mid-load.** Open a video in a background tab and **immediately**, without waiting for it to finish, press **Reload** on SayAgain's card in `chrome://extensions`. Return to the tab. | Expected by the current design: **no interface until the page is reloaded.** This is the second deliberate fence in `srs.md` §4.20, not a defect — the step exists so it is not mistaken for one, and so Lev can see how often it happens on his own machine. |
| **Update while the person is mid-action.** Update the extension with the deck panel open and a phrase selected in the capture popup. | Expected: the panel comes back (its state is stored); the selected phrase is **lost** with the remount. No test looks at the interface's transitional state, only at its presence. If losing the selection is unacceptable that is a separate item, not a defect of this batch. |
| **The icon on the `chrome://extensions` card immediately after an update, before restarting Chrome** | Chrome sometimes keeps the old icon cached until a restart. If the card still shows the blue `SA`, that is the browser's cache and not our defect — and only a restart tells the two apart. Without this caveat the "icon is new" step produces a false red. |
| That `onInstalled` actually fires and actually carries `install` / `update` — the one binding of item C1 nothing automated can reach. Step: with a YouTube video open and **not** reloaded, press **Reload** on SayAgain's card in `chrome://extensions` (an unpacked extension reports that as `update`), return to the video tab. Within a couple of seconds the strip and the deck tab appear, a phrase can be captured, and the playback position has not moved. | No test can dispatch `onInstalled`, and Playwright can neither install nor update an extension (`DW-90`). A test that pretended to would be green and hold nothing. |
| **Turn SayAgain off and back on from its card, and the already-open tab comes BACK** — open a video, let it load, `chrome://extensions` → the card's toggle off, then on, return to the tab **without reloading**: strip and deck tab within a couple of seconds, a phrase selects and saves, playback position unmoved. *(This row said the exact opposite until 2026-08-08 — "nothing to fix, so nothing to test" — because it was written before Lev commissioned `item C1-b`. Left as it was, it would have told him the fix was a defect.)* | Playwright can neither disable nor re-enable an extension (`DW-90`), and the mechanism leans on the browser clearing its `session:` storage on that toggle — a fact about the browser, not about our code. |
| **Then leave that tab alone for five minutes and just watch the video** — this is the half that a wrong claim would break, and the only step that can catch it | MV3 evicts and revives the worker roughly five times in that window (measured), and **every** revival must decline. If the claim were wrong the interface would remount on each one: strip and deck tab blinking off and back, YouTube's own CC button flickering. No automated test can span five minutes of real eviction — the harness's worker never dies, because an attached debugger keeps it alive (measured, and it is what made the first attempt at this measurement lie). |
| **Restart the browser** with a YouTube video open — close Chrome entirely, reopen, let the tab restore | Expect **exactly one** interface, no blinking, no second strip. This path's measured margin is the one number in DD-34 that is now stale by construction: it was measured before the 250 ms grace existed, so the routine now runs at 250–315 ms against a ~5 s margin rather than at 22–65 ms. Nothing automated can restart a browser and restore a session. |
| **Read the activation log itself** — a capability that did not exist at the first checkpoint. In the service-worker console: `chrome.storage.local.get('activationLog').then(r => console.table(r.activationLog))` | The console cannot be watched live at all — pressing the card's reload button destroys the worker whose console you are inspecting — which is *why* the record is durable. Expect up to five rows, newest last: `trigger: "first-worker-start-since-enable"` for the toggle, `"update"` for ↻, `outcome: "activated"`, `tabsActivated` equal to the number of open **loaded** YouTube tabs, `tabsFailed: 0`, **`errors: []`**, `extensionEnabled: true`. **And a privacy check only a human can make: there must be no URL and no tab title in there — only numeric ids and load statuses.** A video address appearing in that record is a privacy defect and must come straight back. |
| The weak half of the `fetch` patch: if YouTube's own scripts stashed a reference to the original `fetch` before us, the forced re-request bypasses our patch | Only reachable on real YouTube (`e2e/live/`), never in a page snapshot. The observable result would be no strip plus YouTube's own captions — DD-16's designed floor, not a broken page — which is exactly why it needs a human to tell the two apart. |
| On a tab activated **mid-ad**, that the subtitle strip arrives when the ad ends rather than in a couple of seconds (Q7) | A real pre-roll runs up to ~120 s and the live suite's third outcome (`INCONCLUSIVE`) exists for exactly this. Without this step written down, the expected behaviour reads as a failure. |

### Q8 (item C1, what the user sees) — **re-recorded, because the first version asked Lev to accept a cost that does not exist**

If the `MAIN`-world sniffer fails to inject into one tab, that tab does **not** get the app either. The implementation behaves that way; the test stage noticed it was *derived* from DD-34's reasoning rather than stated in it, and asked whether it was intended.

**The first answer written here was wrong in its reasoning.** It said injecting the app alone would mount it, fire the off→on caption toggle into an unpatched page, and produce a **visible CC flicker** over a permanently empty strip. The integration review established that none of that happens, and two measurements confirm it: every part of the caption-enable machinery lives in the **sniffer**, and the app can only post a request — with no sniffer in the page nobody is listening, so **nothing toggles**; and YouTube's own captions are not hidden either, because the hiding follows our strip actually rendering (`RollingSubtitles.vue`, `watch(active, …)`) and it never renders. Putting that to Lev as the price of a decision would have been asking him to endorse a fiction, which is what §13.9's "nothing reaches him unreviewed" exists to prevent.

**Option taken: unchanged — the app is skipped too — for the real reason.** The strip shimmers while a transcript may still land, and the only two things that can end the shimmer — a positive "this video has zero caption tracks" and `auto-captions-exhausted` — are **both raised by the sniffer**. `stores/transcript.ts` computes `stillTrying = !noCaptionTracks && !autoCaptionsExhausted`, so with no sniffer neither signal ever arrives, the shimmer **never** resolves into the honest "No subtitles here" notice, and the user watches it for ever. An endless shimmer is exactly the lie `DW-71` was opened to remove, so re-introducing it is worse than leaving the tab as it was.

What is given up is still named rather than glossed: in that tab the user loses the deck tab, capture from YouTube's own captions, and the storage watch the toolbar switch needs. Close to moot in practice — whatever stops the sniffer's injection (tab closed, navigated away, restricted document) stops the app's too.

## Deferred (§13.8)

Nothing from the acceptance criteria may appear here.

| Item | Why it was deferred |
|---|---|
| **`DW-116`** — the half of `store-icon.acceptance.test.ts` and `build-targets.acceptance.test.ts` that inspects the **built** extension is run by no CI job, because `pnpm -r test` executes with no extension build in front of it (measured: 13 passed / 10 skipped without a build, 23 passed with one) | Not in any item's acceptance and it leaves no user on a broken path — what it leaves is a test not running. `.github/workflows/ci.yml` is outside both tracks' surfaces, and §13.10's "a batch does not grow" is the rule that stops a batch becoming a fortnight. The half of A1's check that would actually have caught the shipped defect — the source-tree byte comparison — **does** run in CI. The fix is one line in the `extension-build` job, which already produces a real build and then runs nothing over it; it is the natural first item of the next batch, or Lev's word away from being taken now. |
