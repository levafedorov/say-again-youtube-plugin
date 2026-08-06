# Batch journal — batch/firefox-support

**Opened:** 2026-08-05
**In it:** Make the extension genuinely build and run on Firefox, bring the browser-support documentation in line with what is actually shipped, and settle what Firefox e2e tooling exists or is worth having

Working state for THIS batch only, and only while it is open (`DEV_RULES.md` §13.12). It is
deleted at close-out — `node scripts/batches.mjs finish` — so nothing here survives into
`main`. Anything that deserves to outlive the batch is not journal material: a decision goes
to `decision-log.md`, a debt to `deferred-work.md`, a defect that shipped to
`known-issues.md`, a requirement to `docs/`.

Keep it current as work moves. This file is what survives a lost context — if it is stale, the
batch's state exists nowhere.

---

## What intake found (§13.3)

Lev's message is the whole intake; `prod-reports/` contributed nothing (no Firefox screenshots
exist, because no Firefox build has ever existed). Two surveys and one measurement established
the starting position, and it is worse than the documents claim:

- **The repo has never produced a Firefox artifact.** `packages/extension/package.json:7,13`
  are bare `wxt build` / `wxt zip` with no `-b` flag, so WXT's default target (chrome) is the
  only output. A repo-wide grep for `-b firefox` / `--browser` returns zero hits.
- **The requirement registers assert the opposite.** `srs.md` NFR18 ("must function correctly
  and identically on Chrome … and Firefox (desktop, minimum version 109)"), CON-01, A-01,
  `urs.md:155`, `dd.md:40` and root `README.md:63` all claim Firefox support. None of it is
  true, and `1-1-project-foundation-and-extension-skeleton.md:54` carries a **ticked checkbox**
  for "Verify `build` produces Chrome MV3 and Firefox artifacts" that was never true.
- **A Firefox MV3 build does succeed once you ask for it.** Measured on 2026-08-05:
  `wxt build -b firefox --mv3` produced `.output/firefox-mv3` with `background: { scripts: [...] }`
  (the event page Firefox needs) and a correct MV3 manifest. So the plumbing gap is a missing
  command, not a broken framework — which is what `cws-upload.mjs:175` already said.
- **AMO's own validator rejects that build.** `web-ext lint` gives **1 error**: the extension
  name is 47 characters and AMO's ceiling is 45. Plus a warning that
  `browser_specific_settings.gecko.data_collection_permissions` is now required for new
  listings.
- **`DW-86` is half right and its conclusion is wrong.** It says a Firefox build would die on
  `browser.action` because WXT 0.19 defaults Firefox to MV2. The default is real, but it is a
  default — `--mv3` removes the whole problem, and on Firefox MV3 `browser.action` exists.
- **One survey claim was checked and is FALSE.** The code survey reported that Firefox's
  identity redirect URL is a per-installation UUID and therefore cannot be pre-registered with
  Google. MDN states the opposite: the URL "is derived from your extension's ID", and is stable
  precisely *because* `browser_specific_settings.gecko.id` is set explicitly — which it already
  is. Google sign-in on Firefox is therefore ordinary work, not a blocker.
- **No Firefox test tooling exists anywhere in the repo** — no `firefox` Playwright project, no
  `web-ext`, no `geckodriver`, no `installTemporaryAddon`. CI installs Chromium only
  (`ci.yml:80`). That answers the third thing Lev asked outright.

---

## Items and acceptance

| # | Item | Acceptance — the observable behaviour that decides it | Track |
|---|---|---|---|
| A | **A Firefox build target exists and produces an add-on AMO would accept** | A1–A6 below | `chore/firefox-build-target` |
| B | **The product actually functions in Firefox** — the runtime divergences | B1–B6 below | `fix/firefox-runtime-parity` |
| C | **Firefox e2e tooling** — mechanical proof the add-on loads and mounts | C1–C4 below | `chore/firefox-e2e-harness` |
| D | **The shared documents stop claiming what is not true** | D1–D5 below | batch branch (orchestrator, §13.2 duty 3) |

### Item A — Firefox build target

- **A1.** One command produces a Firefox add-on: `.output/firefox-mv3` with
  `manifest_version: 3` and `background: { scripts: [...] }`. **No command in the repo produces
  a Firefox MV2 build** — MV3 is pinned for the Firefox target, which is what makes `DW-86`'s
  `browser.action` collapse unreachable rather than merely unlikely.
- **A2.** One command runs AMO's own validator against that folder and **exits 0 with zero
  errors**. Today it exits non-zero.
- **A3.** The emitted Firefox manifest declares, under `browser_specific_settings.gecko`: an
  add-on id that is not a placeholder `example.com` address; `strict_min_version` no lower than
  `128.0` (the real floor for the `world: 'MAIN'` sniffer — `DW-9`); and
  `data_collection_permissions` that truthfully describes what the extension sends.
- **A4.** **The Chrome manifest does not change.** Every key Chrome had before is present and
  identical afterwards, except keys that are genuinely per-browser. Held by a test, not by
  inspection — this is the regression that would cost a Chrome release.
- **A5.** `pnpm release:extension` and `pnpm release:upload` still select the Chrome zip, never
  the Firefox zip and never the WXT sources zip. Held by added cases in
  `scripts/build-release.test.mjs` and `scripts/cws-upload.test.mjs`, whose existing comments
  already predicted exactly this hazard.
- **A6.** Zipping the Firefox target produces both the add-on zip and the sources zip AMO
  requires for review, and neither is reachable by the Chrome upload path.

**Public interface (§13.4).**

- `packages/extension/package.json` scripts, added: `build:firefox`, `zip:firefox`,
  `lint:firefox`. Existing `build` / `zip` / `e2e` keep their exact current meaning (Chrome).
- `wxt.config.ts`: the `manifest` function's argument widens from `({ mode })` to
  `({ mode, browser, manifestVersion })`. It must stay a single function — a second config file
  would be a second definition site for the same manifest (§1.1).
- Output-folder contract, relied on by item C: `.output/firefox-mv3` (production),
  `.output/firefox-mv3-e2e` (`--mode e2e`). Set by the existing `outDirTemplate`; do not change it.
- `scripts/build-release.mjs`: `STORE_ZIP_SUFFIX` stays `'-chrome.zip'` and `BUNDLE_DIR` stays
  `chrome-mv3`. This item does **not** make the release script Firefox-aware — see deferred.

### Item B — Firefox runtime parity

**Rewritten 2026-08-05, after the architecture stage measured the premises.** The first version
of B1 below asserted that phrase capture returns an empty string on Firefox. **That was false**,
and it was the finding this whole item was built around. The architecture stage reproduced the
real topology in Firefox 151 and drove an actual mouse drag: Gecko's `window.getSelection()`
**does** pierce shadow trees, the existing `??` already returns `"bravo charlie delta"`
byte-identical to Chromium, and the guard at `RollingSubtitles.vue:641` holds on both. Capture is
not broken on Firefox. Three further reported divergences were struck the same way (DD-33,
*"What was struck"*). Acceptance that describes a bug which does not exist would have the track
"fix" nothing and the test author assert nonsense, so it is corrected here rather than annotated.

- **B1.** **The shadow-selection divergence has one home, and that home verifies rather than
  guesses.** `getSelectionWithin` returns the first candidate selection whose range actually
  resolves inside the requested root, else `null` — no engine test, no user-agent sniff, no
  build-time constant. The three call sites (`RollingSubtitles.vue:613-617,637`,
  `use-selection-overlay.ts:99-101`, `use-subtitle-capture.ts:66`) stop carrying their own copy
  of the same `??`. **Why this is still worth doing now that capture works on both:** both legs
  of that `??` are non-standard vendor behaviours pointing in opposite directions, and Gecko's is
  the one the standard defines away. When Gecko converges on the spec, a verifying seam yields
  *no* phrase; three copies of a guess yield the *wrong* phrase, silently, on the product's
  central action.
- **B2.** **The background script survives load on Firefox with every listener registered.**
  Nothing at module scope dereferences an API that may be absent: `resolveActionSurface()` is
  read once into one `const`, and both the badge projection and the `onClicked` registration
  derive from that single answer (`background.ts:425,764`). A runtime without the API then costs
  the toolbar switch and nothing else — never sync, translation and auth as well, which is the
  total collapse `DW-86` described.
- **B3.** **`isWriterContext()` no longer infers "I am the single analytics writer" from
  `typeof window === 'undefined'`.** That is a test for "MV3 service worker", and a Firefox event
  page has a `window`, so the proxy is simply wrong on Gecko. The inferred default inverts to
  `false`: an undeclared context is not the writer. Failing closed costs one message hop; failing
  open corrupts a queue the drain deletes by position. Today only the explicit
  `declareAnalyticsWriter()` at `background.ts:50` stands between that and a silent Firefox
  analytics failure.
- **B4 — WITHDRAWN 2026-08-05 by Lev, and B3 with it.** *"не делай эту аналитику … не добавляй
  хранилище и тд … дефолтно выключенный тумблер это на практике минус аналитика … не парься и не
  меняй ничего для неё."* The argument is his and it is right: a permission that is off by default
  is not *analytics with consent*, it is simply *no analytics*, so building a gate, a capability
  module and a queue policy around it buys nothing anybody wanted. **Nothing under
  `src/lib/analytics/` changes in this batch** — reverted to its state on the batch branch, verified
  by an empty diff, not by inspection. **B3 is withdrawn too**, because it was defensive rather than
  corrective: the worker declares itself the analytics writer explicitly, and a content script
  reaches the right answer under the old code as well, so both contexts are already correct on
  Firefox. The consequence for AMO is not lost — it moves to the deferred list, attached to the
  submission it actually blocks. *(Original text kept below for the record.)*
- ~~**B4.**~~ **Analytics respects Firefox's data-collection consent.** The gate sits at the worker's
  drain — the single writer, so one check covers every event from every surface — and it is a
  *capability* check, so a runtime that cannot answer counts as not granted. This is not optional
  politeness: Mozilla forbids requiring `technicalAndInteraction`, so on Firefox analytics is
  opt-in by construction and sending without consent would be a policy breach.
- **B5.** A Google sign-in on Firefox carries the **Firefox** redirect URL and no code path
  assumes `*.chromiumapp.org`. Proven by test at `auth/App.vue`'s flow level: the flow passes
  `getRedirectURL()` through verbatim and parses an `allizom` callback. **`auth/App.vue` itself
  needs no change** — it already delegates.
- **B6.** The session-changed broadcast reaches open YouTube tabs on Firefox
  (`background.ts:384`). **Struck as a defect — met today**, because a matching host permission is
  sufficient on Gecko and we hold one. The deliverable is the unit test that pins it, not a fix.
- Unit tests for every one of the above. All six are unit-testable.

**Explicitly NOT in this item, and a change to any of them will be returned at review** (each was
measured, not reasoned — DD-33): `SubtitleReel.vue`'s mask and `user-select` (the unprefixed
companions are already at `:229`, `:273`); `timedtext-sniffer.content.ts` (Gecko runs MAIN-world
scripts in the page global via a PrecompiledScript, so page CSP does not block it and
`cloneInto`/`exportFunction` are not needed); the shadow-CSS copy in `use-control-bar-host.ts` /
`use-caption-layer-host.ts` (WXT 0.19.29 emits a real `<style>` node — the unbounded retry there
is a real defect but it is not a Firefox one, and it is deferred); `packages/shared/src/auth.ts`
(its `:26` allowlist already admits the computed Firefox URL).

**Public interface (§13.4).**

- New module `src/lib/platform/shadow-selection.ts`, exporting
  `getSelectionWithin(root: ShadowRoot | Document | null): Selection | null`. **One home for the
  divergence**, used by all three call sites — not three copies of the same `??` (§1.1).
- New export from `src/lib/toolbar/action-state.ts`: `resolveActionSurface(): ActionSurface | null`.
  The existing `ActionSurface` type and `applyActionState` signature are unchanged, and
  `createActionProjection` keeps taking an `ActionSurface`. **Known limit, accepted rather than
  worked around:** `ActionSurface` cannot carry `onClicked` without widening a type this batch
  fixed before fan-out, so `background.ts` still reaches `browser.action.onClicked` one line
  downstream of the guard that authorises it. Deferred, not hidden.
- `src/lib/analytics/track.ts`: `isWriterContext()` keeps its signature; only its **inferred
  default** inverts (undeclared → not the writer). `declareAnalyticsWriter()` is unchanged.
- The Firefox consent gate is internal to the drain and exposes no new public signature.
- No other public signature changes. Everything else is internal.

### Item C — Firefox e2e tooling

**The spike returned `conditional-go` (2026-08-05)** and the bar it was given was met with
evidence, not inference: `playwright-webextext@0.0.5` + Playwright's bundled Firefox 151
installs the unsigned add-on from `.output/firefox-mv3` over the remote debugging protocol,
**headless, no human interaction**, and `say-again-ui` was observed attached with the real
compiled app CSS inside its shadow root — 3/3 runs green at 2.6–3.1 s each. Two parallel
workers also ran clean on separate debugger ports.

**The condition is not about launching Firefox — it is that the suite's *seeding* layer has no
Firefox port.** Every `seedSettings` / `seedCards` / `storageSet` in the Chromium suite goes
through `context.serviceWorkers()` → `chrome.storage.local.set(...)`. Measured on Firefox MV3:
`serviceWorkers()` → 0, `backgroundPages()` → 0, and Playwright's Firefox **cannot navigate to a
top-level `moz-extension://` URL** at all (times out on every `waitUntil`, while a `fetch()` of
the same origin returns 200). So C is scoped to what needs no seeded state.

- **C1.** `web-ext lint` — AMO's own validator — runs as part of item A's Firefox build path, so
  the manifest-level breakage AMO would reject is caught by a command rather than by reading.
- **C2.** **One command gives a runnable answer to "is there Firefox e2e tooling".** It loads the
  built add-on into a real Firefox and asserts the content script mounted on a local YouTube
  snapshot — headless, in seconds, no human clicking.
- **C3.** The harness fails **loudly and specifically** when the add-on does not come up, rather
  than timing out anonymously. A smoke test whose failure message is "timeout" teaches people to
  re-run it, which is the exact failure `DW-89` documents for the Chromium suite.
- **C4.** `e2e/COVERAGE.md` states plainly what is covered on Firefox, what is not, and where the
  uncovered part is covered instead — §10's rule that manual coverage is **declared, never
  assumed**. In particular it must say outright that no Firefox test seeds state, and why.
- **C5.** The new dependency is pinned and its risk is written down where the next person will
  find it (single maintainer, still `0.0.x`, ~400 lines, vendorable if it goes stale).

### Item D — The shared documents (batch branch, not a track)

`dd.md`, `srs.md`, `urs.md` and the maps have one definition site each and are corrected on the
batch branch, never from a track (§13.2 duty 3).

- **D1.** `srs.md` NFR18, CON-01 and A-01 state what is actually true about browser support,
  including the real Firefox minimum version rather than 109.
- **D2.** `urs.md:155,211` and UN-14 agree with `srs.md` (DOC_RULES rule 10).
- **D3.** `dd.md:40` no longer asserts this repo "produces MV3 + Firefox builds from one
  codebase" as a settled fact, and the Firefox target gets a real `DD-xx` recording the
  decisions: MV3 not MV2, the `128.0` floor and what it costs, the add-on id, and the shadow
  selection seam.
- **D4.** Root `README.md:63` stops calling Firefox "a supported target via WXT", and
  `DELIVERY.md` says what the Firefox release path is and is not.
- **D5.** `DW-9` and `DW-86` are resolved or restated against what this batch actually did —
  neither is left pointing at a world that no longer exists (§7.3). `considerations.md` records
  the trade-offs taken as `T-xx`.

---

## Architecture decisions (§13.5)

Decided on the batch branch, before fan-out. **A track does not re-decide any of these.** The
reasoning and the alternatives are in `docs/mvp/dd.md` **DD-33**; one line each here.

1. **MV3 is pinned in `wxt.config.ts` (`manifestVersion: 3`), not by `--mv3` in each script.** WXT
   defaults Firefox to MV2; a flag restates the fact in every command and is wrong the first one
   that forgets. The config is its one home; `--mv2` becomes the only route to MV2 and nobody types it.
2. **The `manifest` option stays one function, and exactly two keys branch on `browser`:** `name`
   and `browser_specific_settings`. Everything else is identical because it is written once.
   `hooks['build:manifestGenerated']` and `transformManifest` are **rejected** — a second place the
   manifest is decided.
3. **`browser_specific_settings` is removed from the Chrome manifest**, not left there carrying stale
   values. That is the one key Chrome loses, and it is the whole of A4's exception list.
4. **`strict_min_version` is `128.0`.** Binding constraint is `world: "MAIN"` (Gecko 128). Not 127
   (host-permission grant), not 109 (`browser.action`), not 140 — see T-72.
5. **`getSelectionWithin` verifies, it does not branch on engine.** It returns the first candidate
   selection whose range actually resolves inside the requested root, else `null`. No
   `import.meta.env.FIREFOX`, no user-agent test. A future Gecko change then costs *no* capture, not
   *wrong* capture.
6. **`resolveActionSurface()` is a runtime capability read, called once into one `const` in
   `background.ts`.** The projection and the `onClicked` registration both derive from that single
   answer. Not a build-time constant.
7. ~~**The analytics data-collection gate lives at the worker's drain**~~ **— WITHDRAWN by Lev 2026-08-05; no gate exists. See DW-105.** Original:, the single writer — one check
   covers every event from every surface — and it is a **capability** check (`permissions.contains`
   with `data_collection`), so a runtime that cannot answer counts as "not granted".
8. ~~**`isWriterContext()`'s inferred default inverts to `false`.**~~ **— WITHDRAWN with decision 7; track.ts is unchanged. See DW-109.** Original: An undeclared context is not the
   writer. `typeof window === 'undefined'` is a test for "MV3 service worker", and a Firefox event
   page has a `window` — the proxy is simply wrong on that engine. Failing closed costs one message
   hop; failing open corrupts a queue the drain deletes by position.
9. **Three reported divergences are struck and must NOT be "fixed".** `-webkit-mask-image`,
   `browser.tabs.query({url})` and the shadow-CSS copy. Measured, not reasoned — see DD-33
   *"What was struck"*. A change to any of them is out of scope and will be returned at review.

**The one thing A and B must not do is agree.** B's resolver is correct whether or not A's MV3 pin
lands (it is a runtime read), and A's pin is correct whether or not B's seam lands. They are coupled
in reasoning and independent at runtime — which is the §1.4 test, and it passes.

---

## Surface map (§13.5, §4.1)

Files each item **owns**. Anything not listed here is nobody's this batch.

### Item A — `chore/firefox-build-target`

| File | Why |
|---|---|
| `packages/extension/wxt.config.ts` | the `manifest` function widens to `({ mode, browser, manifestVersion })`; `manifestVersion: 3` pin; the two branching keys |
| `packages/extension/wxt.config.test.ts` *(new)* | A3 + A4. Tests the **manifest function**, not a build: import the config, call `manifest()` for each target. Cheap, pure, and it tests the definition site |
| `packages/extension/package.json` | `build:firefox` / `zip:firefox` / `lint:firefox`; `web-ext` devDependency (WXT has no lint integration of its own) |
| `scripts/build-release.test.mjs` | A5 — added cases only |
| `scripts/cws-upload.test.mjs` | A5 — added cases only |

**A does NOT touch** `scripts/build-release.mjs` or `scripts/cws-upload.mjs`. `STORE_ZIP_SUFFIX` /
`CHROME_ZIP_SUFFIX` stay `-chrome.zip` and already exclude both Firefox artifacts by name
(`…-firefox.zip`, `…-sources.zip`). A5/A6 are satisfied by existing behaviour; the work is proving it.

### Item B — `fix/firefox-runtime-parity`

| File | Why |
|---|---|
| `src/lib/platform/shadow-selection.ts` *(new)* + its test | B1 — the one home for the divergence |
| `src/components/redesign/RollingSubtitles.vue` | B1 call site (`:613-617,637`) — delete the local helper, call the seam |
| `src/lib/capture/use-selection-overlay.ts` | B1 call site (`:99-101`) |
| `src/lib/capture/use-subtitle-capture.ts` (+ its existing test) | B1 call site (`:66`) |
| `src/lib/toolbar/action-state.ts` (+ its test) | B2 — `resolveActionSurface()` |
| `src/entrypoints/background.ts` | B2 — one `const`; the `:764` `onClicked` deref moves behind it |
| `src/lib/analytics/track.ts` (+ its test) | B2 — the writer default inverts; the Firefox consent gate |
| `src/entrypoints/auth/oauth-flow.test.ts` | B5 — proves the flow uses `getRedirectURL()` verbatim and parses an `allizom` callback. **Test only; `auth/App.vue` needs no change** |

**B does NOT touch, and these are the traps:**
- `SubtitleReel.vue` — **struck.** The unprefixed `mask-image` / `user-select` are already there (`:229`, `:273`), and Gecko supports every property used.
- `timedtext-sniffer.content.ts` — **no change.** Gecko runs MAIN-world scripts in the page global via a PrecompiledScript, so page CSP does not block it and `cloneInto` / `exportFunction` are not needed.
- `use-control-bar-host.ts`, `use-caption-layer-host.ts` — **struck as a Firefox issue.** WXT emits a real `<style>` node. The unbounded rAF retry is real and is deferred, not fixed here.
- `background.ts:384` `tabs.query({url})` — **struck.** A matching host permission is sufficient on Firefox. B6 is met today; the deliverable is the unit test.
- `packages/shared/src/auth.ts` — **no change.** The `:26` allowlist already matches the computed Firefox URL. Verified against the regex.

### Item C — `chore/firefox-e2e-harness`

| File | Why |
|---|---|
| `packages/extension/e2e/firefox/**` *(new)* | the spike and, if it returns, the smoke run (C4) |
| `packages/extension/e2e/COVERAGE.md` | C3 |
| `packages/extension/e2e/README.md` | C2 |
| `.github/workflows/ci.yml` | C1 — running `lint:firefox` in CI |
| `packages/extension/package.json` | **an `e2e:firefox` script — this is the overlap, see below** |

### Item D — shared documents (batch branch, orchestrator; **off-limits to every track**)

`docs/**` in its entirety — `mvp/dd.md`, `mvp/srs.md`, `mvp/urs.md`, `mvp/considerations.md`,
`DELIVERY.md` — plus root `README.md` and `_bmad-output/**` (including `deferred-work.md` and this
journal). **No track writes any of these**, not even to record its own deferral: that goes in the
journal's Deferred table and the orchestrator promotes it.

**Already done by the architecture stage** (do not redo): D3 in full (DD-01 corrected, DD-33 written),
D1 (`srs.md` NFR18, CON-01, A-01, plus new CON-12/CON-13), D2 (`urs.md` UN-14, `:155`, `:211`), and the
`considerations.md` half of D5 (T-71, T-72). **Left for D:** root `README.md:63`, `DELIVERY.md` (D4),
and the `deferred-work.md` half of D5. For that last one the answers are already decided, so D is
transcription rather than judgement:

- **`DW-9` (Firefox `world:MAIN` minimum version) — CLOSED by item A.** Its whole content was "raise
  `strict_min_version` to 128 or provide a Firefox-compatible capture path". A3 raises it to `128.0`;
  the cost of dropping 109–127, and why the second capture path was refused rather than deferred, is
  now `considerations.md` **T-72**.
- **`DW-86` (a Firefox build dies on `browser.action`) — CLOSED, but not the way it predicted, and the
  restatement is the point.** It concluded the collapse followed from WXT defaulting Firefox to MV2.
  The default is real; the conclusion was not. Under MV3 Firefox **has** `browser.action`, so pinning
  `manifestVersion: 3` in `wxt.config.ts` (decision 1 above) makes the collapse unreachable rather than
  merely unlikely — no alias and no polyfill. B2's `resolveActionSurface()` still lands, as the guard
  that stops a *module-scope* dereference from ever being able to take the worker down again.
  Its parting shot — that `dd.md` §1 claimed one-codebase Firefox builds — is fixed at DD-01.
- **Three new entries** are queued in the Deferred table below, each already carrying its fix direction.

### Disjointness

| Pair | Verdict |
|---|---|
| **A ∩ B** | **disjoint — may run concurrently.** A is config + build + release tests; B is runtime source. Not one file in common. |
| **A ∩ C** | **overlap on `packages/extension/package.json` → serialize.** C also *depends* on A: C1 runs the `lint:firefox` script A creates, and any Firefox harness loads the artifact A's build produces. **C starts after A merges back to the batch branch.** |
| **B ∩ C** | disjoint in files. C's COVERAGE.md statements describe B's behaviour but are written after B lands. |
| **any track ∩ D** | disjoint by rule — D is documents only, and they are off-limits to tracks. |

**Recommended order:** A and B in parallel → C after A. C's spike may be started at any time, since a
spike merges nothing (§8).

---

## Out and back

Who holds what, and what came back. A returned item names the track it went home to and why.

| Track | Sent out | Returned | Reason |
|---|---|---|---|
| `chore/firefox-build-target` | 2026-08-05 — item A (A1–A6) to `story-dev`. Worktree `../say-again-chore-firefox-build-target` | — | **REVIEWED AND APPROVED** — implementation `e6477b7`, independent tests `24e5088`, one review finding fixed on the branch `8007d44`. Review re-proved A4 the expensive way (two real Chrome builds, key-by-key diff: exactly one key gone, key order unmoved) and ran the full e2e suite (**245 passed**). It also **rejected** the `newestZip` lead I handed it, by measurement: the release tests run the script as a process against a real folder, so mutating the suffix filter reddens four tests — the rule is protected by behaviour, not by text. Ready to merge.  *(earlier: `test-author` running, then review.)* **Orchestrator re-verified the load-bearing claim independently**: `lint:firefox` exits 0, Firefox name 44 chars, MV3 with `background.scripts`, gecko block exact. Also grepped `packages/extension/src/` for engine sniffing — **zero**; the only two Firefox mentions are explanatory comments |
| `fix/firefox-runtime-parity` | 2026-08-05 — item B (B1–B6) to `story-dev`. Worktree `../say-again-fix-firefox-runtime-parity` | — | **implementation done** (`684cf68`); `test-author` running, then review. 84 files / 1250 unit tests green, full e2e suite **245 passed** on a bundle carrying every functional change. Four surface-map deviations reported — **all four accepted**, see below |
| `fix/firefox-runtime-parity` | **returned 2026-08-05** — one finding, from Lev's question "and where will you keep them?" | sent home | **The comment above the consent gate in `drain.ts` is false and is disproved four lines below it.** It claims the held events "are subject to the queue's ordinary seven-day prune, so an install that never grants consent quietly discards its own analytics". They are not: the prune is a side effect of `takeBatch` (line 136) and the gate returns at line 132, so on an install that never grants, **nothing is ever pruned by age** — only the 200-event cap bounds it. **Behaviour is correct and must not change**; the description is what is wrong. Worth the round trip because the orchestrator repeated the claim to Lev as fact, having read the comment instead of the control flow — which is precisely the cost of a wrong comment sitting where the next person looks. |
| `chore/firefox-e2e-harness` | not cut — **serialized after A** (overlap on `packages/extension/package.json`; C1 runs the `lint:firefox` script A creates) | — | waiting on A |
| item D (shared docs) | orchestrator, on the batch branch. `dd.md`/`srs.md`/`urs.md`/`considerations.md` done by the architecture stage; `README.md` + `DELIVERY.md` §6.7 done; `deferred-work.md` remains (deliberately last — it records resolutions, and DW-9/DW-86 are not resolved until A and B actually land) | — | in progress |

**Item B's four surface-map deviations — orchestrator's ruling: all four accepted.** Recorded
because a deviation waved through silently is how a surface map stops meaning anything.

1. **`drain.ts` touched, which the map did not list.** The map put the consent gate in `track.ts`;
   B4 and decision 7 both say it lives **at the worker's drain**, and `track.ts` is the seam, not the
   drain. The map was wrong and the acceptance criterion was right — the track followed the
   criterion, which is the correct precedence. Neither file belongs to A, C or D, so no disjointness
   is broken.
2. **The consent capability is its own module** rather than a private function. Correct: the drain
   needs it and `track.ts` does not use it at all.
3. **B6's test sits in `lib/messaging/`, not beside the entrypoint.** Forced, not chosen: WXT treats
   every top-level file in `src/entrypoints/` as an entrypoint, so a `*.test.ts` there is compiled
   into the extension and `wxt prepare` dies on the `vitest` import. **Item C must know this** before
   it adds anything under `e2e/` that looks like an entrypoint.
4. **`permissions.getAll()` instead of the `permissions.contains(...)` decision 7 named
   parenthetically.** Accepted, and the reasoning is better than the decision's: `contains` returns a
   bare boolean, and a runtime that does not understand the `data_collection` key may **ignore the
   unknown property and answer `true`** for the empty set it did understand — which would send
   analytics on Firefox 128–139, the exact breach the gate exists to prevent. `getAll()` reports the
   grant, so "the runtime did not tell us" and "not granted" collapse to the same answer. Same
   mechanism family, same intent, safer failure direction.

**Also worth carrying forward — how B4 keeps Chrome out of it by construction.** The gate first asks
whether **this build's manifest** declares `data_collection_permissions` at all; if not — every Chrome
build — it returns "allowed" without touching the permissions API. So Chrome is not merely *expected*
to pass the gate, it never enters it. Keying on that inner key rather than on `browser_specific_settings`
is what makes it correct both before and after item A removes that block from Chrome — the two tracks
are unmerged and each had to be right without the other.

**Owed, and easy to skip — the §13.6 test stage.** Both `story-dev` agents are writing their own
unit tests as they go. That is fine as regression cover and it is **not** what §13.6 asks for: the
table there gives tests to a **separate `test-author` that never reads the implementation diff**,
precisely because tests written beside the code mirror the code and go green while blind to the case
the code missed. So when A and B report done, each gets a `test-author` pass driven by the acceptance
criteria and the public interface in this journal **only**. Recorded here because it is the stage a
tired orchestrator drops, and the journal is what survives a lost context.

---

## REJECTED at the first checkpoint, 2026-08-06 — and the reason matters more than the defect

Lev loaded the Firefox add-on, tried to save a phrase, and got no translation. **The batch's
central claim — "the product works on Firefox" — was false**, and the machinery said green.

**The defect, measured against the running dev backend:**

```
OPTIONS /translate  →  404 Not Found     ← what Firefox sends first
POST    /translate  →  200 OK            ← what curl sent, which is why it looked fine
```

Firefox's own console, from Lev's session: `Cross-Origin Request Blocked … (Reason: CORS header
'Access-Control-Allow-Origin' missing). Status code: 404.` The **404 is the signal**, not the CORS
line — the request reached the backend and was answered by its default handler.

**Cause.** The backend has **no CORS handling at all** — grep `packages/backend/src` for `cors`,
`hono/cors`, `Access-Control`: nothing. It never needed any, because Chrome MV3's background is a
**service worker** and a fetch from it under `host_permissions` bypasses CORS entirely, sending
**no preflight**. Firefox MV3's background is an **event page** — an ordinary DOM context with a
real `moz-extension://<uuid>` origin — so it preflights like any page, and the preflight 404s.
**The backend has silently depended on a Chrome-specific exemption since it was written.** So on
Firefox, translation, sync, sign-in and billing are all dead; the strip and phrase capture work,
which is the smaller half and is exactly what made it look fine.

**Why no automated check could have caught it — this is the lesson, not the excuse.**

| Suite | Why it was blind |
|---|---|
| Firefox smoke (`e2e/firefox/`) | **never touches a backend** — it asserts mounting against a local page snapshot |
| Chromium e2e (245) | a **fake** backend, and Chromium, which sends no preflight |
| Live YouTube (4/4) | Chromium again |
| Unit tests | the network is mocked |

There was **no path** through any of it to this defect. It took five minutes of a human loading
the add-on. That is what the manual check-list is for, and it is why §13.9 puts the checkpoint
before the merge rather than after.

**Two wrong diagnoses were offered to Lev before the right one**, and both were reasoned rather
than measured: that Firefox never grants host permissions at install (false — it does since 127;
only *temporary* add-ons loaded via `about:debugging` are not granted), and that the `:3000` port
in the `host_permissions` pattern was to blame (Firefox genuinely does not support ports in match
patterns — MDN, bugs 1362809/1468162 — but stripping it changed nothing). The lesson repeats the
one from item B: measure first. A probe took one command and settled it.

**Sent to:** `fix/firefox-backend-cors`, cut from the batch branch, as an ordinary participant
(§13.9 — a defect belonging to no single track gets its own branch). **`main` is untouched.**

**A delivery consequence Lev has to know, separate from the fix itself.** This defect lives in the
**backend**, and the backend reaches users by a deploy, not by a store release. So even after the
batch lands, **production Firefox stays broken until `deploy-backend.yml` is pressed.** That is
not true of anything else in this batch, all of which ships inside the extension.

Measured 2026-08-06 against the live production backend, because the test stage named the edge as
its most serious unclosed risk:

```
curl -i -X OPTIONS https://api.say-again.app/translate -H 'Origin: moz-extension://…'
→ HTTP/1.1 404 Not Found
  x-cloud-trace-context: 0971d22af2e2918db57a5fba262dfd0c;o=1
```

**The 404 is ours, not Cloudflare's.** `x-cloud-trace-context` is set by Cloud Run, so the
preflight travelled through the Cloudflare Worker and reached the service — the Worker is **not**
short-circuiting `OPTIONS`. Had it been, this fix would not have reached production Firefox users
at all and the answer would have been a Worker change instead. Worth re-verifying with the same
command **after** the deploy: expect 204 with the origin reflected.

---

## Batch-branch testing (§13.2 duty 2)

**Final assembly, all three tracks merged, 2026-08-05:**

| | |
|---|---|
| `pnpm -r typecheck` | green (3 packages) |
| `pnpm -r test` | **116 files green** — shared 2, backend 24, extension 90 |
| `pnpm test:scripts` | **144 pass, 0 fail** |
| `lint:firefox` (AMO's own validator) | **errors 0**, 4 known warnings, each with a written answer |
| `e2e:firefox` (real Firefox 151, headless) | **4 passed** — mounts, carries the compiled bundle, degrades correctly, **and reaches the background event page** |
| `e2e:live` (real youtube.com) | **4 passed, 0 failed, 0 inconclusive** |
| `node scripts/journal-local-ids.mjs` | none outside the journal |
| `node scripts/batches.mjs check` | ok |
| Chromium e2e | **245 passed** (10.1m), zero failures, zero flakes on this run |

- **Live YouTube suite — RUN, 2026-08-05, `4 passed, 0 failed, 0 inconclusive`.** Once for the
  batch, on the batch branch, in the main worktree, against the production Chrome bundle rebuilt
  to include both merged tracks. **The valuable result is the second check:** dragging a phrase on
  the live strip opened the capture popup carrying `"[Music] We're no strangers to"` — so item B's
  new shadow-selection seam returns real text on real YouTube, not the empty string the opening
  survey predicted. Also passed: the sniffer capturing YouTube's own transcript (the strip drew
  after **68 s**, every second of it real pre-roll ad — which is exactly why this suite cannot be
  a CI job), the deck jump landing and holding at 120 s, and an abandoned jump never yanking the
  user later.
- **Chromium e2e suite** — 245 passed, run on each track and again after each merge.
- **Card-limit atomicity probe — deliberately NOT run.** §13.2 asks for it when the batch touches
  the limit-enforcement path; this batch does not go near it. Recorded rather than silently
  skipped, per §10's rule that manual coverage is declared.

---

## Second-pass verification, after `fix/firefox-backend-cors` merged (2026-08-06)

Re-run in full on the batch branch **before** Lev is handed anything, which is what buys him a
delta instead of the whole list (§13.9).

| | |
|---|---|
| `pnpm -r typecheck` | green |
| `pnpm -r test` | shared 2, backend **26 files** (+2 CORS files), extension 90 — all green |
| `pnpm test:scripts` | **144 pass, 0 fail** |
| `e2e:firefox` (real Firefox 151) | **4 passed** |
| Chromium e2e | **245 passed** (8.6m) |
| `e2e:live` (real youtube.com) | **4 passed, 0 failed, 0 inconclusive** |
| **Live dev backend, `OPTIONS /translate`** | **204** — was 404. Origin reflected, `authorization` allowed, `Vary: Origin` set |

**The review's own measurements, kept because they are the evidence, not the claim:** Chrome was
proven byte-identical by building the pre-change `app.ts` alongside the new one and running
**eleven** request shapes with no `Origin` through both — same status, same body, exactly one
added header (`Vary`), none changed. 29 hostile origins refused. 8 production mutations, all red.

**One of the review's findings is worth carrying past this batch.** The anti-header-injection
guard — the byte-identical round-trip check — was held by **no test at all**: deleting it left
168 CORS tests green. The reason is genuinely non-obvious: Node's `URL` parser **silently strips**
tabs and CR/LF before parsing, so `moz-extension://ab\r\ncd` becomes a perfectly ordinary `abcd`
and satisfies every other check. Only the byte comparison rejects it — and a tab, unlike CR,
*does* reach the response header. Closed on the branch with four cases and the reasoning written
beside them.

**One claim of ours was measured and found too pessimistic**, which is worth recording because it
runs the other way from the usual: the `Vary: Origin` cost was described as "two long-cached
static routes now cache per-origin". Measured live — `CF-Cache-Status: DYNAMIC` — Cloudflare does
not cache those pages at all, and browser-side both the iframe and the script load carry no
`Origin`, so the cache key is unchanged. The cost is zero.

---

## SECOND checkpoint — the DELTA check-list (§13.9)

**Lev re-walks only what the fix could have touched.** Everything else is re-proved by machine —
the full unit, script, Chromium-e2e, Firefox-smoke and live-YouTube suites are re-run on the batch
branch before he is handed anything, exactly as on the first pass. That is the rule, and its point
is that three rounds of fixes must not cost three full manual passes.

**What the fix touched:** the backend, and only the backend — one new middleware and one line in
`app.ts`. No extension file changed. So the delta is *everything that crosses the network*, on both
browsers, and nothing else.

### Δ1. Firefox — the thing that was broken

- **Prepare:** the dev backend must be **restarted** so it carries the fix
  (`pnpm --filter @say-again/backend dev`). Reload the add-on in `about:debugging` afterwards.
- **Do:** select a phrase on a subtitled video and save it. Then sign in with Google.
- **Must be visible:** the translation appears on the capture card — where it previously said
  *Translation offline*. Sign-in completes and the card syncs.
- **Confirm:** `about:debugging` → SayAgain → **Inspect** → Network. `POST http://localhost:3000/translate`
  now succeeds. The `OPTIONS` before it returns **204**, not 404.

### Δ2. Chrome — that the backend change did not disturb it

- **Do:** the same two actions on Chrome.
- **Must be visible:** identical to before. Chrome never sends a preflight, so it should notice
  nothing at all.
- **Why it is in the delta:** the change is in the backend, which both browsers share. This is the
  only place a backend fix could regress the browser that actually ships.

### Not in the delta, and why

Firefox loading, the subtitle strip, phrase capture, the toolbar switch, the AMO validator, the
Chrome manifest — none of them touches the network, and none of them shares a file with the fix.
They are re-proved by the suites, not by Lev.

**One thing that is not a check but must be said:** this defect is in the **backend**, which reaches
users by a deploy rather than a store release. **Production Firefox stays broken until
`deploy-backend.yml` is pressed**, even after this batch lands. Nothing else in the batch behaves
that way.

---

## Manual check-list for Lev (§13.9) — the FIRST pass, kept for reference

Format per `CLAUDE.md`: what to prepare (copy-pastable) → what to do → what must be
**visible** → how to confirm. Agent-checkable steps are marked so Lev does not repeat them.

### Preparation (once, ~2 minutes)

```bash
# from C:\Users\flsfe\Desktop\programming\say-again-youtube-plugin  (on batch/firefox-support)
pnpm install
pnpm --filter @say-again/shared build
pnpm --filter @say-again/extension build            # Chrome  → .output/chrome-mv3
pnpm --filter @say-again/extension build:firefox    # Firefox → .output/firefox-mv3
pnpm --filter @say-again/backend dev                # leave running, :3000
```

**One step only Lev can do, and Firefox sign-in fails without it.** Supabase dashboard →
Authentication → URL Configuration → **Redirect URLs** → add exactly:

```
https://f8b3bc69daf74e11dce2875a338143871fb212a1.extensions.allizom.org/
```

That address is not a guess: Gecko derives it from the add-on id (lowercase-hex SHA-1 of
`sayagain@say-again.app`), it is fixed for ever, and it was computed independently twice —
by the architecture stage from the Gecko source, and again by the test author, matching to
the character. Google needs **nothing**: our flow redirects to Supabase's callback, so
Google never sees this URL.

### 1. Firefox — the add-on loads and the product actually works *(the point of the batch)*

- **Do:** open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on** → pick
  `packages\extension\.output\firefox-mv3\manifest.json`. Then open any YouTube video that
  has subtitles.
- **Must be visible:** the SayAgain subtitle strip under YouTube's own controls, exactly as
  on Chrome. Drag across a phrase → the capture card appears **carrying that phrase's text**.
- **Why this step and not a smaller one:** the text is the whole question. The survey that
  opened this batch claimed capture returns an **empty string** on Firefox; that was measured
  false and the claim was withdrawn — this is where you see for yourself which is true.
- **Confirm:** save it, open the Cards panel, the card is there with its text.
- *(Agent has already checked mechanically: the add-on installs into a real Firefox and the
  content script mounts with the compiled CSS — `pnpm --filter @say-again/extension e2e:firefox`.)*

### 2. Firefox — the toolbar switch, and that the background survived

- **Do:** click the SayAgain icon in the Firefox toolbar. Then click it again.
- **Must be visible:** the strip disappears and an **OFF** badge appears over the icon;
  clicking again brings both back.
- **Why:** this is the one thing that would have collapsed. A module-scope dereference of a
  missing toolbar API throws inside the background script and takes **every listener below it**
  with it — sync, translation, sign-in — not just the switch. If the switch works, the worker
  loaded whole.
- **Confirm:** with it ON, `about:debugging` → this add-on → **Inspect** → Console shows **no**
  `TypeError`.

### 3. Firefox — sign-in, sync and translation *(needs the Supabase step above)*

- **Do:** sign in with Google from the extension. Then save a phrase.
- **Must be visible:** the Google account chooser opens in a normal window; after choosing,
  it closes and the extension shows you signed in. The saved card shows a translation.
- **If it fails at Supabase's callback screen**, the redirect URL above is not registered yet
  — that is the one prepared step, not a defect.

### 4. Chrome — no regression *(the browser that actually ships)*

- **Do:** load `.output\chrome-mv3` at `chrome://extensions` as usual, open a subtitled video,
  drag-select a phrase, save it.
- **Must be visible:** identical to before this batch. Same strip, same capture card, same text.
- **Why it is on the list at all:** the shadow-selection seam this batch introduced sits on the
  **capture path** — the product's central action — and it is shared by both browsers.
- *(Machine-checked already: 245 e2e tests in real Chromium, plus the live-YouTube run.)*

### 5. AMO's own validator — run it yourself, it takes seconds

```bash
pnpm --filter @say-again/extension lint:firefox
```

- **Must be visible:** `errors 0`. Four warnings are expected and each has an answer written
  down (journal → Deferred → "The AMO warning inventory").
- **Why:** this is the same validator Mozilla runs at review. Before this batch it **refused**
  the build outright — the name was 47 characters against a ceiling of 45.

### Not on your list, deliberately

The card-limit atomicity probe (`verify-card-limit-atomicity.mts`) is **not** run for this
batch: §13.2 requires it when the batch touches the limit-enforcement path, and this one does
not go near it. Said out loud rather than silently skipped.

---

## Questions for Lev (§13.7)

Never a block. The option already taken is part of the entry.

| # | Question | Option taken |
|---|---|---|
| Q1 | **AMO caps an add-on's name at 45 characters; ours is 47**, so the store name cannot ship as-is on Firefox. The name is a deliberate product decision Lev made on 2026-08-03 and it is the store listing itself, so shortening it is his call, not the agent's. | Used a 44-character name **for the Firefox target only**, keeping all four words a learner searches for: `SayAgain — Shadow YouTube to Learn Languages`. Chrome's name is untouched. |
| Q2 | **The add-on id is a placeholder** — `say-again@example.com`. It is public, it appears in AMO, and it permanently pins the Google sign-in redirect URL, so it cannot be changed later without re-registering that URL. | Took `sayagain@say-again.app` — the domain Lev already owns (`project_prod_env_identifiers`). Changing it later is possible but costs a re-registration — in **one** console, Supabase's, not two (see Q4's correction). The id it pins the URL to is now computed and written down in DD-33. |
| Q3 | **Raising the Firefox floor to 128 drops Firefox 109–127.** The caption capture needs a `world: 'MAIN'` content script, which Gecko only supports from 128 (`DW-9`). | Raised the floor to `128.0`. The alternative is a second, Firefox-only capture path, which is a feature-sized piece of work and not what was asked for. |
| Q4 | ~~Google sign-in on Firefox needs one URL allowlisted in **two** consoles Lev owns (Google Cloud OAuth client, and Supabase's redirect allowlist).~~ **Corrected by the architecture stage 2026-08-05 — it is ONE console, Supabase's, and Google needs nothing.** The extension sends `redirectTo` to *our* backend, which hands it to Supabase's `signInWithOAuth` (`packages/backend/src/providers/identity-provider.ts:153-161`). Google's registered redirect URI is Supabase's own `/auth/v1/callback` and does not change — **Google never sees the Firefox URL**, so it cannot reject it either. Only **Supabase → Authentication → URL Configuration → Redirect URLs** needs the new entry. Still Lev's, because it is live-service state. | The exact URL is computed and permanent — Gecko takes lowercase-hex SHA-1 of the UTF-8 add-on id under `extensions.allizom.org` (`toolkit/components/extensions/child/ext-identity.js`). For `sayagain@say-again.app` it is **`https://f8b3bc69daf74e11dce2875a338143871fb212a1.extensions.allizom.org/`**. One check-list step. Nothing on our side is browser-specific: `auth/App.vue:211` already asks `browser.identity.getRedirectURL()`, and `packages/shared/src/auth.ts:26` already admits `*.extensions.allizom.org` — **no backend change**, verified against the regex. Until it is registered, Firefox Google sign-in fails at Supabase's callback, not at Google's screen. |
| ~~Q6~~ | **WITHDRAWN 2026-08-05 — Lev: "отставить, вообще не парься по поводу аналитики".** Both analytics questions are the agent's call from here; they do not go to the checkpoint. **What is NOT withdrawn is the consent gate itself** — Mozilla forbids *requiring* the `technicalAndInteraction` permission, so an add-on that sends without a grant fails AMO review. That is store policy, not a preference, and §13.8 does not allow deferring it. Kept as built; the options recorded below stand as taken. | *(kept for the record)* |
| ~~Q6 (original)~~ | **A Firefox user has no way to switch analytics ON from inside SayAgain.** The grant lives in `about:addons`; nothing in the product asks for it or even mentions it. So "opt-in" in practice means "off for essentially everyone on Firefox", not "off until they choose". | **Built no such control** — it is a UX decision with wording attached, and wording is Lev's. If it should be offerable, the shape is `permissions.request({ data_collection: [...] })` behind a settings toggle, and the toggle needs a sentence explaining what it turns on. Nothing is broken either way: the product works identically, only the numbers differ. |
| ~~Q7~~ | *(withdrawn with Q6 — agent's call, not a checkpoint question)* **Events recorded on Firefox while consent is withheld are held, not thrown away.** *(Restated 2026-08-05 — the first version of this row was wrong, see the Out-and-back ledger.)* On a grant, what is transmitted is **only the events from the last seven days, and at most 200** — anything older is discarded by the prune that runs first, before anything is sent. | **Held.** Purging is data-loss behaviour nobody asked for; the queue is bounded at 200 events and drops the oldest (`ANALYTICS_QUEUE_MAX`, a few kilobytes), so it cannot grow into the user's storage; and the payload is a random install id plus enums and counters, with no text, URL, email or user id (`packages/shared/src/analytics.ts:215-329`). If Lev would rather nothing pre-dating the grant is ever sent, the alternative is one line — drop the batch instead of holding it. |
| Q5 | **AMO now requires a data-collection declaration** (`data_collection_permissions`, mandatory for new listings since 2025-11-03) — a privacy statement Firefox shows the user at install. It is a legal statement about our product, so the wording is Lev's, not the agent's. | Declared from what the code provably transmits: `required: ['websiteContent']` — the selected caption text goes to our backend to be translated, and that is the core feature, so it cannot be optional. `optional: ['technicalAndInteraction', 'authenticationInfo']` — analytics (AMO permits `technicalAndInteraction` **only** in `optional`) and sign-in, which the product works without. The analytics allowlist (`packages/shared/src/analytics.ts:215-329`) sends only a random install id plus enums and counters — no text, no URLs, no email, no user id — so nothing stronger is warranted for it. **Amended by the architecture stage 2026-08-05, three additions — the split above is kept, it was right:** (1) **`browsingActivity` added to `optional`** — the declaration as written omitted it, and it must not ship omitted: a saved card carries `video_url` and `video_title` to the `videos` table (`dd.md` §6), which is squarely "specific URLs… users view". It belongs in `optional` for the same reason `authenticationInfo` does — it only happens once there is an account. (2) **`personallyIdentifyingInfo` added to `optional`** — Mozilla scopes `authenticationInfo` to "passwords, usernames, PINs" and puts the **email address** under `personallyIdentifyingInfo`; we transmit both, so both are named. (3) **This declaration is not free — it is a behaviour change, and it is the user-visible half.** Because Mozilla forbids requiring `technicalAndInteraction`, the Firefox build **must send no analytics until the user grants it**, and below Firefox 140 (where the key is not understood at all) it sends none ever. Taken: gate it at the worker's drain — DD-32's single writer, one check for every event — failing closed. Chrome is untouched and keeps collecting as it does today. So the honest summary for Lev is: *on Firefox, analytics is opt-in and will mostly be off.* |

---

## Deferred (§13.8)

Nothing from the acceptance criteria may appear here.

| Item | Why it was deferred |
|---|---|
| **The data-collection consent gate — a hard prerequisite for the first AMO submission** *(Lev's call, 2026-08-05; **attached to the AMO-release row below, not separate from it**)* | Lev withdrew this work: a default-off permission is in practice just no analytics, so the machinery earns nothing. **Deferring it is safe today only because publishing to AMO is itself deferred** — the rule bites at submission, and nothing is submitted. It is recorded here rather than dropped because the two are one decision: **on the day someone prepares the first AMO submission, either the gate exists or `technicalAndInteraction` comes out of the manifest declaration.** Shipping the declaration while collecting regardless is a false statement to users and grounds for rejection. The manifest declaration itself stays as item A built it — the other three categories (`websiteContent`, `browsingActivity`, `personallyIdentifyingInfo`) describe card sync and sign-in, are accurate, and have nothing to do with analytics. **No user is on a broken path:** there are no Firefox users, by construction, and Chrome is untouched. |
| **AMO release automation** (`web-ext sign`, AMO API credentials, an `amo-upload.mjs` beside `cws-upload.mjs`, a release-workflow job) | Outside the fence: Lev asked that the product *work* on Firefox, not that it be *published* there. It needs an AMO account and API credentials only Lev can create, and it is release plumbing rather than product behaviour. No user is on a broken path — there are no Firefox users yet, by construction. |
| **Porting the 40-spec Chromium e2e suite to Firefox** | Every spec resolves the extension id from an MV3 **service worker** (`fixtures.ts:118-121`) and drives state through raw `chrome.storage`/`chrome.action` calls in that worker (`helpers.ts:177-190,476-480`). Firefox has neither, so this is a harness rewrite, not a configuration change. Item C buys the smoke level instead, which is what tells us the add-on is alive at all. |
| **A state-seeding bridge for Firefox tests** (the spike's stated condition) | Measured, not guessed: on Firefox MV3 Playwright sees no service worker and no background page, and cannot navigate to a top-level `moz-extension://` URL, so there is no way to reach `browser.storage` from a test. The two ways out are a hand-written modern RDP client (~200–300 lines; `playwright-webextext`'s vendored web-ext 7.1.1 client dies on the watcher's notification packets) or a **test-only seeding bridge compiled into the `--mode e2e` build**, which the already-separate e2e build makes clean. Deferred because it is a harness capability, not Firefox support: no acceptance criterion needs it, and every Firefox behaviour that depends on seeded state is on Lev's manual check-list instead. **The second option is the recommended direction** — it is browser-agnostic and would let the existing specs run on both. |
| **Nothing wakes the analytics drain the moment Firefox consent is granted** *(item B, → `DW-xx`)* | There is no `permissions.onAdded` listener, so on Firefox a held backlog waits for the next ordinary flush trigger (the one-minute alarm or the next event) rather than going out on the grant. **Deferred:** no acceptance criterion asks for it, nothing is lost — the events are held, not dropped (Q7) — and the delay is bounded by the existing alarm. **Fix direction:** a `permissions.onAdded` listener that arms the flush; roughly three lines, in the worker that already owns every other listener. |
| **`vitest.config.ts` lists included test files explicitly, so a new test file at the package root is invisible rather than skipped** *(item A test stage, → `DW-xx`)* | `include: ['src/**/*.test.ts', 'wxt.config.test.ts']`. A test file added beside `wxt.config.ts` is not *run and skipped* — it is **never collected**, and `pnpm test` stays green with whatever it asserted unguarded. The independent test author did not walk into it (it put its file under `src/`) and left a comment saying why, so nothing is currently unguarded; the trap is for the next person. **Deferred, not fixed:** the fix is a widened glob, and a glob that also sweeps the package root can start collecting files nobody meant as tests — that wants its own look, not a hurried edit inside a Firefox batch. **Fix direction, narrowed by the item A review:** `include: ['src/**/*.test.ts', '*.test.ts']`. The earlier worry about a wide glob sweeping in unintended files applies to a *recursive* pattern; `'*.test.ts'` without `**` looks only at the package root, where exactly one such file exists. Cheaper than this row originally read. |
| **Analytics single-writer correctness on Gecko now rests on the ORDER of two lines** *(item B test stage, after Lev withdrew B3, → `DW-xx`)* | With B3 reverted, `isWriterContext()` is again `writerOverride ?? typeof window === 'undefined'` — a test for "am I an MV3 service worker" standing in for "am I the single writer". Both real contexts still answer correctly on Firefox (the worker declares itself explicitly; a content script has a `window` on both engines and so is correctly not the writer), so **nothing is broken**. What is left is that correctness depends entirely on `declareAnalyticsWriter()` staying the first executable statement in `background.ts`, and the test that guarded it was reverted with the rest. **Deferred rather than fixed, and the reason is the owner's decision, not an oversight:** Lev withdrew analytics work from this batch — "не меняй ничего для неё" — and a guard test is still a change for it. **Fix direction:** either restore the inversion (`writerOverride ?? false`), or, cheaper, a text-level guard in the shape of `one-writer-boundary.test.ts` asserting that `declareAnalyticsWriter()` precedes any `track(` call in `background.ts`. **Fix when:** analytics is next in scope for any reason. |
| **The AMO warning inventory — all FOUR of them** *(item A, corrected by the track review 2026-08-05, → `DW-xx`)* | `lint:firefox` reports `errors: 0, warnings: 4`. This row previously listed only two and asserted they were "not a Firefox matter", which left the other two looking like an unexplained regression to whoever ran the command next. The full inventory, each with the answer ready **before** the first conversation with a human AMO reviewer rather than improvised during it: **(1,2) `UNSAFE_VAR_ASSIGNMENT` ×2** — `innerHTML` in compiled bundle code, identical on the Chrome artifact, pre-existing, nothing to do with Firefox. **(3) `KEY_FIREFOX_UNSUPPORTED_BY_MIN_VERSION`** and **(4) `KEY_FIREFOX_ANDROID_UNSUPPORTED_BY_MIN_VERSION`** — these two *are* ours: `data_collection_permissions` is understood from Firefox 140 (Android 142) and our floor is 128. The floor is set by `world: "MAIN"` (DD-33), not by this key, so on 128–139 the key is simply inert. **Raising the floor to 140 to silence them is rejected** — it would drop twelve more Firefox versions to remove a warning that breaks nothing. All four are warnings, not errors, so A2 holds. |
| **The Mozilla sources archive builds nothing** *(item A track review, → `DW-xx`)* | Measured by unpacking the real artifact: `say-againextension-1.1.0-sources.zip` contains **197 files and only `packages/extension`** — no root `package.json`, no `pnpm-workspace.yaml`, no lockfile, no `packages/shared`. So an AMO reviewer who unpacks it and runs an install hits `"@say-again/shared": "workspace:*"` with no workspace to resolve, cannot build, and returns the submission — days, not minutes. WXT defaults the sources root to the extension package and our config never overrides it. **Checked and NOT true: there are no secrets in it** — zero `.env` files, WXT honours `.gitignore`. **Deferred because AMO submission itself is deferred**, no acceptance criterion is broken (A6 asks that both archives appear, and they do), and there are no Firefox users by construction. **Fix direction:** `zip: { sourcesRoot: '../..' }` plus a carefully written `excludeSources` list — the care is the point, since that archive would otherwise carry `supabase/`, `prod-reports/`, `_bmad-output/` and the backend, and a hasty exclusion list sends Mozilla things we never meant to send. Do it with the AMO submission work, not before. *(`downloadPackages` was considered and does not apply — it fetches from the npm registry and `@say-again/shared` is unpublished.)* |
| **A Firefox user can revoke the host permission and the extension goes silently dead** *(architecture stage, → `DW-xx`, `srs.md` CON-12)* | MV3 host permissions on Firefox are granted at install (127+) but stay **revocable from `about:addons` at any time** — permanently unlike Chrome. With `*://*.youtube.com/*` revoked the content script never runs, so nothing of ours is on the page to notice it or explain it; with the backend origin revoked, sync, translation and sign-in fail as ordinary network errors. **Deferred because no acceptance criterion covers it** and it needs a user action to reach. The shape of an answer is a `permissions.contains` check in the background worker — the only context still running — plus somewhere to say it, which is a UX question and therefore Lev's. |
| **The shadow-CSS copy retries forever with no bound and no signal** *(architecture stage, → `DW-xx`)* | `use-control-bar-host.ts:64-66,143` and `use-caption-layer-host.ts:8-9,94` copy the compiled CSS by reading `<style>` elements out of `say-again-ui`'s shadow root, and re-try on **every animation frame, forever**, whenever the copy comes back empty. **This is not a Firefox problem and must not be "fixed" as one** — it depends on the builder, not the engine: WXT 0.19.29 emits a real `<style>` node via `@webext-core/isolated-element`, with no `adoptedStyleSheets` branch anywhere in `wxt/dist`, so it works on both engines. What is real is that it works by way of a **transitive dependency's internal DOM shape** that no WXT type promises, and that its failure mode is permanently-unstyled controls plus a busy loop rather than an error. **Fix direction:** one owner for the copy instead of one per host, and a bounded retry that reports. **Fix when:** the player-UI host mechanism is next opened. |
| **`ActionSurface` does not carry `onClicked`** *(architecture stage, → `DW-xx`)* | The batch's public interface fixes the `ActionSurface` type at its three setters, so `resolveActionSurface()` can authorise the `onClicked` registration but cannot *be* the thing that registers it — `background.ts` still reaches `browser.action.onClicked` one line downstream of the guard. Safe under the MV3 pin, and one line short of tidy. **Fix when:** that interface is next open. |
| **A Firefox live-YouTube suite** (`e2e/live/`) | Its load-bearing trick is Blink-specific: YouTube serves an empty `/api/timedtext` body to a browser that looks automated, and the two knobs that defeat that — dropping `--enable-automation` and `--disable-blink-features=AutomationControlled` (`live/harness.mjs:60,67`) — have no Gecko equivalent. Porting it means rediscovering that problem from scratch with different tooling. |

