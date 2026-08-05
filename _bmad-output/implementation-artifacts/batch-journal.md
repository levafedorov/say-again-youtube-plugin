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

- **B1.** **Selecting a phrase in the subtitle strip yields that phrase's text on Firefox.**
  Today it yields an empty string: `ShadowRoot.getSelection()` is Chrome-only and the
  `window.getSelection()` fallback does not reach into a shadow tree on Gecko
  (`RollingSubtitles.vue:613-617`, `use-selection-overlay.ts:99-101`,
  `use-subtitle-capture.ts:66,80`). This is the single divergence that makes the product not
  work rather than merely look wrong, so it is the item's centre.
- **B2.** **The background script survives load on Firefox with every listener registered.** No
  top-level dereference of an API that may be absent; `browser.action` is reached through an
  MV-aware alias behind the `ActionSurface` seam that `action-state.ts` already defines, so a
  missing API costs the badge and nothing else — never sync, translation and auth as well
  (`background.ts:425,764`, `DW-86`).
- **B3.** The subtitle reel keeps its top and bottom fade on Firefox — `-webkit-mask-image` at
  `SubtitleReel.vue:228` gains an unprefixed companion, which Gecko is the reason for.
- **B4.** The controls teleported into YouTube's player chrome — the Cards button, the subtitle
  pill, the caption layer — render **styled** on Firefox. The shadow-CSS copy at
  `use-control-bar-host.ts:64-66` and `use-caption-layer-host.ts:8-9` reads `<style>` elements
  out of the shadow root and returns `''` if WXT emitted constructed stylesheets instead; both
  call sites then retry forever rather than failing.
- **B5.** A Google sign-in on Firefox reaches Google carrying the **Firefox** redirect URL, and
  no code path assumes `*.chromiumapp.org`. The exact redirect URL this add-on id will produce
  is computed and written into the check-list, so it can be registered.
- **B6.** The session-changed broadcast still reaches open YouTube tabs on Firefox
  (`background.ts:384`, `browser.tabs.query({ url })`), or no longer depends on URL-filtered query.
- Unit tests for each of the above that is unit-testable. B1, B2 and B6 all are.

**Public interface (§13.4).**

- New module `src/lib/platform/shadow-selection.ts`, exporting
  `getSelectionWithin(root: ShadowRoot | Document | null): Selection | null`. **One home for the
  divergence**, used by all three call sites — not three copies of the same `??` (§1.1).
- New export from `src/lib/toolbar/action-state.ts`: `resolveActionSurface(): ActionSurface | null`.
  The existing `ActionSurface` type and `applyActionState` signature are unchanged, and
  `createActionProjection` keeps taking an `ActionSurface`.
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

## Out and back

Who holds what, and what came back. A returned item names the track it went home to and why.

| Track | Sent out | Returned | Reason |
|---|---|---|---|
| `chore/firefox-build-target` | — | — | not yet cut |
| `fix/firefox-runtime-parity` | — | — | not yet cut |
| `chore/firefox-e2e-harness` | — | — | pending spike |

---

## Questions for Lev (§13.7)

Never a block. The option already taken is part of the entry.

| # | Question | Option taken |
|---|---|---|
| Q1 | **AMO caps an add-on's name at 45 characters; ours is 47**, so the store name cannot ship as-is on Firefox. The name is a deliberate product decision Lev made on 2026-08-03 and it is the store listing itself, so shortening it is his call, not the agent's. | Used a 44-character name **for the Firefox target only**, keeping all four words a learner searches for: `SayAgain — Shadow YouTube to Learn Languages`. Chrome's name is untouched. |
| Q2 | **The add-on id is a placeholder** — `say-again@example.com`. It is public, it appears in AMO, and it permanently pins the Google sign-in redirect URL, so it cannot be changed later without re-registering that URL. | Took `sayagain@say-again.app` — the domain Lev already owns (`project_prod_env_identifiers`). Changing it later is possible but costs a re-registration in two consoles. |
| Q3 | **Raising the Firefox floor to 128 drops Firefox 109–127.** The caption capture needs a `world: 'MAIN'` content script, which Gecko only supports from 128 (`DW-9`). | Raised the floor to `128.0`. The alternative is a second, Firefox-only capture path, which is a feature-sized piece of work and not what was asked for. |
| Q4 | **Google sign-in on Firefox needs one URL allowlisted in two consoles Lev owns** (Google Cloud OAuth client, and Supabase's redirect allowlist). The agent has no access to either, and this touches live-service state. | Computed the exact URL and put the two console steps in the check-list. Everything on our side works the moment it is registered; until then Firefox sign-in fails at Google's screen. |
| Q5 | **AMO now requires a data-collection declaration** (`data_collection_permissions`, mandatory for new listings since 2025-11-03) — a privacy statement Firefox shows the user at install. It is a legal statement about our product, so the wording is Lev's, not the agent's. | Declared from what the code provably transmits: `required: ['websiteContent']` — the selected caption text goes to our backend to be translated, and that is the core feature, so it cannot be optional. `optional: ['technicalAndInteraction', 'authenticationInfo']` — analytics (AMO permits `technicalAndInteraction` **only** in `optional`) and sign-in, which the product works without. The analytics allowlist (`packages/shared/src/analytics.ts:215-329`) sends only a random install id plus enums and counters — no text, no URLs, no email, no user id — so nothing stronger is warranted for it. |

---

## Deferred (§13.8)

Nothing from the acceptance criteria may appear here.

| Item | Why it was deferred |
|---|---|
| **AMO release automation** (`web-ext sign`, AMO API credentials, an `amo-upload.mjs` beside `cws-upload.mjs`, a release-workflow job) | Outside the fence: Lev asked that the product *work* on Firefox, not that it be *published* there. It needs an AMO account and API credentials only Lev can create, and it is release plumbing rather than product behaviour. No user is on a broken path — there are no Firefox users yet, by construction. |
| **Porting the 40-spec Chromium e2e suite to Firefox** | Every spec resolves the extension id from an MV3 **service worker** (`fixtures.ts:118-121`) and drives state through raw `chrome.storage`/`chrome.action` calls in that worker (`helpers.ts:177-190,476-480`). Firefox has neither, so this is a harness rewrite, not a configuration change. Item C buys the smoke level instead, which is what tells us the add-on is alive at all. |
| **A state-seeding bridge for Firefox tests** (the spike's stated condition) | Measured, not guessed: on Firefox MV3 Playwright sees no service worker and no background page, and cannot navigate to a top-level `moz-extension://` URL, so there is no way to reach `browser.storage` from a test. The two ways out are a hand-written modern RDP client (~200–300 lines; `playwright-webextext`'s vendored web-ext 7.1.1 client dies on the watcher's notification packets) or a **test-only seeding bridge compiled into the `--mode e2e` build**, which the already-separate e2e build makes clean. Deferred because it is a harness capability, not Firefox support: no acceptance criterion needs it, and every Firefox behaviour that depends on seeded state is on Lev's manual check-list instead. **The second option is the recommended direction** — it is browser-agnostic and would let the existing specs run on both. |
| **A Firefox live-YouTube suite** (`e2e/live/`) | Its load-bearing trick is Blink-specific: YouTube serves an empty `/api/timedtext` body to a browser that looks automated, and the two knobs that defeat that — dropping `--enable-automation` and `--disable-blink-features=AutomationControlled` (`live/harness.mjs:60,67`) — have no Gecko equivalent. Porting it means rediscovering that problem from scratch with different tooling. |

