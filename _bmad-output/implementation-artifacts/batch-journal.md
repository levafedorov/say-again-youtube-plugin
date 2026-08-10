# Batch journal — batch/trust-the-suite

**Opened:** 2026-08-10
**In it:** the suite proves what it claims: per-run e2e isolation (DW-94/DW-89), a fake backend no softer than the real one (DW-127/DW-114), seeded specs that really hydrate (DW-131), built-bundle checks that actually run in CI (DW-116/DW-118)

Working state for THIS batch only, and only while it is open (`DEV_RULES.md` §13.12). It is
deleted at close-out — `node scripts/batches.mjs finish` — so nothing here survives into
`main`. Anything that deserves to outlive the batch is not journal material: a decision goes
to `decision-log.md`, a debt to `deferred-work.md`, a defect that shipped to
`known-issues.md`, a requirement to `docs/`.

Keep it current as work moves. This file is what survives a lost context — if it is stale, the
batch's state exists nowhere.

## State

- **2026-08-10** — batch cut from `main` @ `5a0e3ea`.
- **2026-08-10** — acceptance written (`44e43d4`), before any distribution (§13.4).
- **2026-08-10** — architecture done (`cf4da70`), documents only, register untouched. **DD-37** new
  (e2e occupancy), **DD-11** extended (built-artifact acceptance layer + the "the fake may be
  stricter, never looser" rule), **DD-35** extended (the floor is now enforced against the built
  artifact, not only derived), **AC-112**/§4.20 in `srs.md`, **T-74** in `considerations.md`.
  `urs.md` deliberately unchanged — UN-68 already carries the user-facing promise and nothing a
  user meets moved.
- **Waves, and they are not negotiable:** everything collides with A on `e2e/helpers.ts`,
  `package.json`, `e2e/README.md` and `e2e/COVERAGE.md`. So **wave 1 is track A alone**; B, C and D
  start only after A has merged into this branch. Inside wave 2, `e2e/README.md` and
  `e2e/COVERAGE.md` are serialized **C → B** (C retires the uuid trap note, B then appends).

### Measured baseline, taken by the orchestrator on the batch branch before any track started

`pnpm --filter @say-again/extension test` on `3a9ab2a`, on this machine, with a **stale** build
present in `.output/`:

```
Test Files  98 passed (98)
     Tests  1495 passed | 20 skipped (1515)
  src/build-targets.acceptance.test.ts   44 tests | 15 skipped
  src/store-icon.acceptance.test.ts      23 tests |  5 skipped
```

**`DW-116`'s own figure — "13 passed / 10 skipped" — is not wrong, it is environment-dependent,
and that is a trap worth naming.** How many gated assertions skip depends on what happens to be
built in `.output/` at that moment: nothing built at all (a fresh CI runner) skips the most, a
stale build skips fewer because some gates compare against inputs that did not move, and a fresh
build skips none. So **no fixed number is the target.** The target is: *zero skipped in these two
files, in CI*. Track D measures that **on a CI run**, not locally; anyone quoting a local count as
proof is quoting the weather.

Also the floor for track A's obligation to prove its tests run: **98 test files** today.

### CORRECTION, 2026-08-10, later the same day — the heading below was too strong

The section below concluded "the suite cannot currently go green". **That is wrong, and the
evidence that corrects it arrived from track B**, whose e2e author ran the whole suite in its own
worktree and got **266 passed, 0 failed** across three shards (90 + 90 + 86, 2.7 + 4.6 + 3.8
minutes). Track A's implementer had reported the same shape (250/0, twice) and I had discounted
it; two independent green full runs is no longer something to discount.

**So the corrected finding is not "it cannot pass" but something more precise and, for a gate,
just as bad: the suite's verdict depends on what else is running on the machine, not on the code
under test.** Four measurements of essentially the same tree:

| Who | Where | Result |
|---|---|---|
| Track A implementer | track A worktree, quiet | **250 / 0**, twice |
| Track A reviewer | track A worktree, busy | 82 / 3 on one shard |
| Orchestrator | batch branch, 4 agents running, 2.7 GB free | **239 / 11** |
| Track B e2e author | track B worktree | **266 / 0** across three shards |

Measured cause: one run's own Chromium + runner peaks at **0.94 GB**, and the failures are
**always** `Tearing down "context" exceeded the test timeout of 30000ms` — never an assertion.
With free memory near 2 GB the machine cannot close a browser inside the ceiling, and `DW-119`
already documents the identical shape at 3.9 GB free.

**Two claims in the section below are also softened by this, and both were mine:**
- **`smoke:15` is not inherently over the limit.** I cited `DW-73`'s "about 32 seconds against a
  30-second ceiling" as if it were a property of the test. Measured in isolation here it passes in
  **6.1 s**. Whatever makes it slow is accumulated run state or load, not the test.
- **The `deck-replay` pair is not simply deterministic either.** It failed in my loaded run and in
  the reviewer's, and passed in both green runs. The landing-watcher leak `DW-89` describes is
  real and is still the best explanation for why *those two* are the first to fall, but "fails
  always" is not what the evidence says.

**What this does to acceptance A.6** ("the full suite still passes"): it is **met** — twice
measured green on this batch's code, by two independent agents in two worktrees. What is *not*
true is that it passes reliably on a loaded machine, and that is a property of the harness, not of
this batch. The checkpoint gets both the green runs and the loaded-machine failures, with the
memory figures, rather than a single reassuring number.

### The original measurement, kept as written (read the correction above first)

**Measured by the orchestrator on the batch branch at `3d84c38`, after track A merged.** Three
shards, then a repeat of one shard on identical code:

| Run | Result | Failed |
|---|---|---|
| shard 1/3 | 83 passed, 2 failed | `deck-replay:160`, `deck-replay:340` |
| shard 2/3 | 79 passed, 5 failed | `player-banner:39`, `player-banner:119`, `review-player:117`, `review-player:130`, `review-player:158` |
| shard 3/3 | 77 passed, 4 failed | `smoke:15`, `spa-navigation:120`, `subtitle-skeleton:77`, `subtitle-skeleton:90` |
| shard 3/3 **again** | 78 passed, 3 failed | `smoke:15`, `spa-navigation:64`, `spa-navigation:83` |

Totals: **239 passed / 11 failed of 250.** The implementer of track A reported "250 passed, 0
failed, twice"; **that is not reproducible here**, and the track reviewer independently got
82/3 on a shard. Three measurements, three different answers — which is itself the finding.

**It is not a regression, and this is proved rather than argued, two ways.** (1) The batch has
changed **no product code at all**: `git diff 5a0e3ea..HEAD -- packages/*/src` is one file,
`build-targets.acceptance.test.ts`, a test. There is nothing to regress. (2) The repeat of shard
3/3 on byte-identical code failed a **different set** — only `smoke:15` recurred. A regression is
deterministic; this is not.

**What it actually is — three causes, of which this batch closes two:**
- `deck-replay:160` / `:340` — the **landing-watcher leak**, named by number in `DW-89`. A deck
  jump arms a 50 ms poll with a five-minute ceiling that the local snapshots can never satisfy.
  Deterministic. Track A's fixture teardown was believed to fix this and **measurably does not**
  (17 ms to close the pages, 30 648 ms for the context anyway, and the control with the teardown
  removed gives 30 734 ms — the same). DD-37 has been corrected on this branch.
- `smoke:15` — `DW-73` already records it: it takes about 32 seconds against a 30-second ceiling,
  so it is over the line before anything goes wrong. Deterministic and cheap.
- Everything else — **machine load**. Measured during the runs: **2.7 GB free of 15.7**, and the
  failures are all `Tearing down "context" exceeded the test timeout of 30000ms`, never an
  assertion. `DW-119` documents the same shape at 3.9 GB free. **Checked and cleared: the 35 node
  processes on this machine total 730 MB — roughly 20 MB each — so they are editor helpers, not
  orphaned fake backends.** `DW-89`'s orphan cause is not active; the memory is going to Firefox,
  Cursor, two Claude sessions and Defender.

**Consequence for acceptance A.6, stated plainly rather than finessed.** A.6 says "the full suite
still passes". It **cannot be satisfied**, and no work inside this batch's fence can satisfy it,
because A.6 rests on a false premise: that the suite passes today. It did not before this batch
and does not now. What *is* satisfied, and provable, is the property A.6 was reaching for — **this
batch changed nothing that could break a test**. §13.8 forbids deferring anything in the
acceptance criteria, so this is **not** being deferred: it goes to Lev at the checkpoint as the
batch's headline question, with the numbers above.

**The question, with the option already taken (§13.7):** the third cause — `DW-119`'s 30-second
ceiling covering **browser teardown**, plus the landing-watcher leak and `smoke:15`'s 32-second
runtime — is now the *only* thing standing between this project and a suite whose green means
something. Taking it here would grow the batch, which §13.10 forbids in as many words. **Taken:
not taken.** It is written up for Lev as the obvious next batch, with the measurements above as
its evidence, rather than smuggled in on the last day of this one.

### A criterion I got wrong, recorded rather than quietly rewritten

**Found by the independent test author, 2026-08-10 — which is the separation of §13.6 paying for
itself on its first use in this batch.** It reported that acceptance A.1 as originally written
contradicts DD-37, and it was right.

- **What A.1 said:** two runs from one worktree *both run to completion*.
- **What DD-37 decided:** they *serialize* — the second is refused with exit code 2.
- **Why the design is right and the criterion was wrong:** two runs in one worktree read the
  **same source tree**, which somebody is editing. Letting both complete would give two verdicts
  about an indeterminate tree and remove the only visible symptom of a genuinely unsafe
  condition. §4.1 already answers it — shared surface, therefore serialize.
- **What the criterion was actually reaching for, and still is:** *no run may silently observe or
  corrupt another's state.* That intent is unchanged; only the mechanism moved, from "isolate
  them" to "refuse the second, loudly". The bar is not lowered — a refusal is strictly more honest
  than two runs quietly disagreeing.
- **Why it happened, since it will happen again otherwise:** I wrote acceptance before the
  architecture stage (the order the process prescribes) and asserted in this journal that it "does
  not depend on those three answers". For A.1 that assertion was false: it encoded a *mechanism*
  — per-run isolation, DW-94's own proposed direction — rather than an observable outcome. **The
  lesson is narrow and worth keeping: acceptance written before architecture must describe what a
  person or machine observes, never how it is achieved.** The other nineteen criteria survived the
  design decision unchanged, which is what a correctly written one does.

The correction is dated and left visible on purpose. §13.4 exists because acceptance written
*after* the code merely describes the code, so a criterion edited mid-batch has to show its
reasoning or it is indistinguishable from moving the goalposts. **This is on the checkpoint list
for Lev**, not buried here.

### Interface holes the test author found, closed by the implementer in the same wave

Reported without stopping (§13.7). Each is a real under-specification of the public interface I
published, not a defect in the code: `E2eBusyError` was referenced but not exported (so the tests
had to identify it by name); `startedAt` had no declared type; whether the worktree is derived
from the process's directory or the module's was unstated; repeat `release()`/`acquire()` in one
process was undefined. Sent back to the implementer.

### The constraint every track is told about, because it is this batch's own disease

`packages/extension/vitest.config.ts` has `include: ['src/**/*.test.ts', 'wxt.config.test.ts']`.
A test file outside those two patterns is **invisible, not skipped** — `pnpm test` stays green and
reports nothing (`DW-108`). Track A's new modules live in `e2e/`, which is outside both patterns,
so a test placed beside them would never run. **Every track must prove its new tests actually
execute** by showing the run count before and after. A batch about tests that prove something
cannot ship a test that does not run.

**A note for every track author, and it is not decoration:** do NOT cite this journal's
acceptance ids (`AC A.1`, `AC C.3`, …) or its item letters in any file outside this one. This
file is deleted at close-out, and a citation to it becomes a pointer to nothing — it has already
happened in four batches, 219 citations in one (`DEV_RULES.md` §12.1, `DW-113`). In a test title
or a comment, state the criterion **in words**. `scripts/batches.mjs finish` will refuse to close
the batch while any such citation survives, so this costs a re-write at the worst possible moment.

## Items and acceptance

Acceptance is the bar the reviewer measures against and the only thing the test author reads
(§13.4, §13.6). "Observable" means: something a person or a machine can watch happen.

### Item A — two e2e runs in one worktree stop destroying each other (DW-94, DW-89)

| id | Acceptance |
|---|---|
| AC A.1 | **Two e2e runs started from the same worktree never observe each other's state** — no `POST /__test/reset` from one reaches the other, no build directory is deleted underneath a live run. **The second run is refused, loudly, with exit code 2**; it does not proceed in parallel. *(Corrected 2026-08-10 — see "A criterion I got wrong" below. The original wording demanded both runs complete, which is a different and worse mechanism, not a higher bar.)* |
| AC A.2 | A runner or fake backend **orphaned by an earlier session** cannot reach a new run. Either the new run is unreachable by it, or the new run refuses to start and names the orphan. What must NOT happen is the shipped behaviour today: silently sharing it. |
| AC A.3 | Any collision that remains possible under the chosen model **reports itself in one line naming the cause and the holder** — never as `Built e2e extension not found`, never as a failed product assertion. This is the expensive half of `DW-94`: the failures are today indistinguishable from product breakage. |
| AC A.4 | `pnpm --filter @say-again/extension e2e:build` and `… e2e` remain **one command each with nothing to launch by hand**, which is the property `e2e/README.md` promises. `e2e:live` and `e2e:firefox` are untouched — they use the production build and the main worktree (§4.7). |
| AC A.5 | The run prints which port and which output directory it is using, so a human reading two consoles can tell which run they are looking at. |
| AC A.6 | The full suite still passes under the new model, with no test rewritten to accommodate it. |

### Item B — the fake backend is no softer than the real one (DW-127, DW-114)

| id | Acceptance |
|---|---|
| AC B.1 | `POST /translate` at the fake backend with a body whose media type is **not** `application/json` is refused with **400** and the error envelope the real route answers (`{ error: { code: 'validation_failed', … } }`, `packages/backend/src/http/routes/translate.ts`). Parameters and casing are tolerated exactly as the real route tolerates them — `application/json; charset=utf-8` is accepted, so an honest client is not broken by a charset. |
| AC B.2 | A refused request **does not advance the translate counters** in `GET /__test/state`: a spec asserting "the vendor was called once" cannot be satisfied by a refusal. |
| AC B.3 | An `OPTIONS` preflight to the routes the extension calls answers with the **same headers the real middleware sets** (`packages/backend/src/http/middleware/cors.ts`) and a success status — not the 404 the fake gives today, which is the identical hole that killed translation, sync and sign-in on Firefox. |
| AC B.4 | The **whole existing e2e suite still passes** with the fake made strict. If a spec goes red, that is a finding about the client and is reported as one — it is never grounds for loosening the fake back. |

### Item C — a seeded spec really hydrates, or says it does not (DW-131)

| id | Acceptance |
|---|---|
| AC C.1 | Every spec that seeds the **fake cloud** does so with ids that pass `CardSchema` (`packages/shared/src/cards.ts:8` — `z.uuid()`), so `listCards` no longer rejects the whole list and silently skips hydration (`lib/sync/cards-api.ts:145-153`). |
| AC C.2 | `review-sync.spec.ts`'s AC-94 test proves the cloud list was **applied**, not merely **fetched**: it carries a positive control — a cloud-only card that must reach the local store — instead of gating on `counts.cardsGet` increasing. |
| AC C.3 | **Anti-vacuity, demonstrated not asserted:** deliberately breaking the production merge path (DD-26) makes that test go **red**. The demonstration is reported with the exact edit used and the observed failure. This is the method that found the defect in the first place and it is the only thing that proves the repair. |
| AC C.4 | If AC-94 turns out **not to hold** once hydration really runs, it is reported as a **product finding** with a reproduction — never repaired by adjusting the test. A product finding here does not fail the item; hiding one does. |
| AC C.5 | The sweep is complete and **stated as a list**: every spec file that seeds the fake cloud is named, with what was found in each. A silent "checked them all" does not satisfy this. |

### Item D — CI actually looks at the built bundle (DW-116, DW-118)

| id | Acceptance |
|---|---|
| AC D.1 | On a **CI run** the conditional suites in `src/store-icon.acceptance.test.ts` and `src/build-targets.acceptance.test.ts` **execute instead of skipping — zero skipped in those two files** — and the run's own output shows it. Measured on CI, never locally: how many skip depends on what happens to be built in `.output/`, so a local count proves nothing (see the baseline above). Any assertion that still cannot run in CI is named, with the reason. |
| AC D.2 | Corrupting the artwork **inside the built bundle** makes CI red. The end-to-end assertion that the bundled icon is byte-identical to the store's is the through-line of the whole icon fix and is currently the headline casualty of the skip. |
| AC D.3 | A check exists that reads the **built** bundles for JavaScript built-ins newer than the declared `minimum_chrome_version`. It is **green on today's code** — which already carries `toSorted`/`toReversed`/`toSpliced` (Chrome 110) against a declared floor of 111 — and **red** when a built-in above the floor is introduced. A check that cannot be landed green on the current tree is not this item's answer. |
| AC D.4 | That check runs in CI against a **real bundle**, not a fixture. |
| AC D.5 | The list of built-ins and their Chrome versions has **one definition site** and a written maintenance rule, so the check does not become the next drift problem — `DW-118` warns explicitly that this list must not be written in a hurry. Firefox's `strict_min_version` is either covered or explicitly excluded, in writing. |

## Tracks and their public interface

Written before fan-out (§13.4) so the test author has something to write against without ever
reading the implementation (§13.6).

### Track A — `chore/e2e-occupancy` (item A) — WAVE 1, alone

Surface: `e2e/occupancy.mjs` *(new)*, `e2e/run.mjs` *(new)*, `e2e/playwright.config.ts`,
`e2e/fixtures.ts`, `e2e/helpers.ts` (**the `FAKE_BACKEND` const only** — line 6),
`e2e/analytics.spec.ts` (:539 host-permission expectation), `packages/extension/package.json`
(the `e2e` / `e2e:build` script strings), `src/build-targets.acceptance.test.ts`
(**`SCRIPTS_BEFORE` two entries only**), `e2e/README.md`, `e2e/COVERAGE.md` (header),
`docs/DELIVERY.md` §4 job 2, and `vitest.config.ts` if that is what it takes to make its own
tests run.

- `e2e/occupancy.mjs`: `e2ePort(): number` (pure; reads/creates `.output/.e2e-port`;
  primary worktree keeps `3100`, a linked worktree derives `3101–3190` from its absolute path),
  `backendOrigin(): string` → `http://localhost:<port>`,
  `acquire(label?): { port, release() }` throwing `E2eBusyError` carrying
  `.holder = { pid, startedAt, label, cwd }`, plus `LOCK_PATH` / `PORT_FILE`.
- `e2e/run.mjs` CLI: `node e2e/run.mjs [--build] [-- <playwright args>]`.
  **Exit codes: `0` pass · `1` the suite failed · `2` busy** (another run holds this worktree's
  lock — the message names pid, age, cwd) · **`3` the worktree's port is occupied with no live
  lock** (a stray or an orphan — the message names the port and how to find its owner).
  **It never slides to another port**, because sliding is how this condition became invisible.
- Env is set **for children only, never exported** — the build child gets `WXT_BACKEND_URL`, the
  playwright child gets `SAYAGAIN_E2E_PORT` + `SAYAGAIN_E2E_BACKEND_URL`. Exporting
  `WXT_BACKEND_URL` would silently change what `wxt.config.test.ts` and
  `build-targets.acceptance.test.ts` compute, and go red for a reason nobody would find.
- `playwright.config.ts` reads `SAYAGAIN_E2E_PORT` and throws a named message when it is absent.
- `helpers.ts`: `FAKE_BACKEND` becomes `process.env.SAYAGAIN_E2E_BACKEND_URL`.
  **Every helper signature is unchanged.**
- `fixtures.ts`: fixture names unchanged (`context`, `extensionId`, `openWatch`, `openHome`,
  `autoResetBackend`); gains a teardown that closes every opened page before `context.close()`.
- `package.json`: `e2e` → `node e2e/run.mjs`; `e2e:build` → `node e2e/run.mjs --build`.

### Track B — `fix/fake-backend-parity` (item B) — wave 2

Surface: `e2e/fake-backend/server.mjs`, `e2e/fake-backend-contract.spec.ts` *(new)*,
`e2e/README.md` (**after C**), `e2e/COVERAGE.md` (**after C**), `packages/backend/README.md`.

- `OPTIONS` on **any** path → `204`. **The header bytes below are MEASURED off the wire from the
  real backend, not remembered** — I first published them with a space after each comma, which was
  a guess and was wrong; track B's reviewer stood up `createExtensionCors()` under
  `@hono/node-server` and captured what actually goes out. Corrected 2026-08-10:
  - `Access-Control-Allow-Methods: GET,HEAD,POST,PATCH,DELETE` (bare commas — Hono `join(",")`)
  - `Access-Control-Allow-Headers: content-type,authorization` (bare commas)
  - `Access-Control-Max-Age: 86400`
  - `Vary: Origin, Access-Control-Request-Headers` on the preflight — **comma-space here, and that
    is not an inconsistency**: Hono `set`s then `append`s, and the Fetch standard's append joins
    with comma-space. Both spellings are what the real backend puts on the wire, which is exactly
    why "tidying them into agreement" would have been the divergence.
  - `Vary: Origin` on every other response.
  - `Access-Control-Allow-Origin: <origin>` **only** for a `moz-extension:` / `chrome-extension:`
    origin, otherwise no such header at all; same reflection on every non-OPTIONS response.
  - `Access-Control-Allow-Credentials` **never**.

  One global preamble, mirroring the real global middleware, not per route. **The spec asserts the
  two list headers as parsed sets, not as bytes** — method tokens case-sensitively (browsers match
  them so), header names case-insensitively (CORS matches those so) — so it cannot go red over an
  encoding while the fake stays byte-faithful.
- `POST /translate` whose `Content-Type` media type is not `application/json` (case-insensitive,
  `;`-parameters ignored, **an absent header counts as not-JSON**) → `400 { error: { code:
  'validation_failed', message: <the fake's own wording> } }`. **The code and the status are the
  contract; the prose is not copied** — the real route keeps the only copy of its message.
- New counter `counts.translateBadMediaType` on `/__test/state`. **Unconditional** — no
  `/__test/config` mode, because the fake is never allowed to be looser.

### Track C — `fix/e2e-cloud-seeds` (item C) — wave 2

Surface: `e2e/helpers.ts` (**`makeCard` only**), `e2e/review-sync.spec.ts`, `e2e/merge.spec.ts`,
`e2e/toolbar-toggle.spec.ts`, `e2e/shared-deck-state.spec.ts`, `e2e/hydration-chase.spec.ts`
(comment), `e2e/README.md` (**before B**), `e2e/COVERAGE.md` (**before B**).

- `makeCard(i, overrides)` — **signature unchanged**; `id` becomes a deterministic valid uuid,
  `00000000-0000-4000-8000-${String(i).padStart(12,'0')}`. Fixing the helper rather than teaching
  every author the trap is what makes it disappear for future specs too.
  `makeDueCards` / `makeCards` unchanged.
- Known blast radius of the id change: `merge.spec.ts:28,81-88`,
  `toolbar-toggle.spec.ts:376,385`, `shared-deck-state.spec.ts:328` (`'seed-9999'`),
  `hydration-chase.spec.ts:93` (comment).

### Track D — `chore/ci-built-bundle-checks` (item D) — wave 2

Surface: `.github/workflows/ci.yml`, `docs/DELIVERY.md` §4 job 3,
`src/browser-floor.acceptance.test.ts` *(new)*, `src/browser-floor.builtins.json` *(new)*,
`packages/extension/package.json` (**devDependencies only**), `pnpm-lock.yaml`.

- `ci.yml`, `extension-build` job, appended **in this order**: `pnpm --filter
  @say-again/extension zip:firefox`, then `pnpm --filter @say-again/extension test`.
  `zip:firefox` is one command, not two — `wxt zip` runs a full build, so it produces
  `.output/firefox-mv3` **and** both archives at once, closing the Firefox-artifact gate and the
  zip gate together.
- `browser-floor.acceptance.test.ts`: a Vitest suite in the same shape as the two beside it —
  reads `.output/`, compares artifact age to inputs, **skips with a printed reason** when there
  is no fresh build. Reads the floor out of the **built manifests**, never out of
  `wxt.config.ts`. On failure reports `{ file, name, requiredVersion, declaredFloor, engine }`
  per hit.
- `browser-floor.builtins.json`: `[{ name, chromeMin, firefoxMin, verdict: 'scan' | 'unchecked',
  pattern?, reason? }]`. Versions come from `@mdn/browser-compat-data` (pinned by the lockfile),
  **never hand-written** — the suite regenerates the classification and **fails on any
  difference**, so a name introduced by a dependency bump lands in front of a human once, at the
  bump. That is the anti-drift answer `DW-118` demanded.

## Out and back

Who holds what, and what came back. A returned item names the track it went home to and why.

| Track | Sent out | Returned | Reason |
|---|---|---|---|
| A — `chore/e2e-occupancy` | 2026-08-10 | — | **MERGED into the batch** at `df2341b`. Reviewed (approve), 4 findings fixed on the branch. |
| B — `fix/fake-backend-parity` | 2026-08-10 | — | Implementation + contract spec done; **one orchestrator ruling being applied** (below). Review not yet started. |
| C — `fix/e2e-cloud-seeds` | 2026-08-10 | — | **MERGED into the batch** at `2e4c6b1`. Reviewed (approve); the decisive break-and-observe was reproduced independently by the reviewer. |
| D — `chore/ci-built-bundle-checks` | 2026-08-10 | — | **MERGED into the batch** at `7741b54`. Reviewed (approve); two findings fixed on the branch, one of them the batch-disease-in-the-cure. |

**Ruling sent to B, against the option its implementer had taken.** It wrote the CORS list
headers with a space after each comma; Hono — and therefore the real backend — emits bare commas.
Both are identical to any parser, and the implementer was right to take one and keep going. I
ruled **byte-identical to Hono** anyway: the fake's licence is *stricter, never looser*, and it has
no licence to be merely *different*. Accepting a harmless divergence is how a mirror quietly
becomes its own thing, and the next divergence then arrives with the same argument and less
scrutiny. In parallel the e2e author was told to compare the **parsed list as a set**, so the spec
cannot go red over an encoding in either direction — and it improved on the instruction, folding
case for header **names** (CORS matches those case-insensitively) but not for **methods** (browsers
match those case-sensitively), which is the more accurate contract.

**Also returned to B, as inside its fence rather than deferrable:** it had fixed `DW-128`'s broken
command in `packages/backend/README.md` and filed the identical broken command *inside*
`verify-card-limit-atomicity.mts` — its own header and its runtime "you are missing .env" hint — as
a `DW-xx` candidate. That is the same defect in the same item, and the copy it left wrong is the
one a person reads at the moment they are stuck. Half-closing a register row is worse than leaving
it open, because it then reads as done.

### READ BEFORE INTERPRETING THE FINAL FULL RUN — track C turned hydration ON across most of the suite

Track C's review found that the track's own stated rule was **wrong**, and the correction matters
more than the defect did. The track said "the only way to seed the fake cloud is
`configureBackend(request, { cards: [...] })` — three files". There is a **second path**: on
sign-in the worker runs `runMergeOnce()` **before** the first sync pass
(`entrypoints/background.ts:1202`), and the merge **uploads the local card store into the cloud**.
So in any **signed-in** spec, a locally-seeded fake id was in the fake cloud within seconds — and
from that moment every `GET /cards` response was rejected wholesale.

**The consequence, stated plainly: cloud hydration was silently disabled across nearly the whole
signed-in half of the suite, not in three files — and this batch has now switched it back on
everywhere.** Those specs have never once run with hydration actually happening. So the single
authoritative full run on this branch is exercising code paths the suite has not exercised in its
life, and **a red test in that run is a candidate finding, not automatically flake**. Judge each
one on its own evidence rather than reaching for `DW-89`.

Mitigation already done, not assumed: the reviewer ran **50 tests of the signed-in half**
(`cards-panel`, `redesign-cards-panel`, `settings-window`, `signed-in`, `billing`,
`player-banner`, `theme`) plus `merge`, `review-sync` and `hydration-chase` — **all green**.

The same discovery invalidates a line in `e2e/README.md` that would have rebuilt the trap: *"a made-up
id in local storage is harmless — nothing validates what is on disk"*. True only while signed
**out**. Fixed on the branch, in the README and in `makeCard`'s own comment, as *"'it is only a
local seed' stops being an excuse the moment the spec is signed in"*.

### Track C's result is the one worth reading, and it is a proof rather than a claim

The independent-break method `DW-131` describes was carried out and reported with its output.
Break: `packages/extension/src/lib/sync/hydration-merge.ts:29` → `if (true) return c`, deleting
DD-26's merge outright, rebuilt (the first attempt showed the edit does not reach the bundle
without `e2e:build` — worth knowing).

- The **rewritten** test goes **red**: the learner's rating rolls back to unreviewed.
- The **old** test, copied verbatim with its old `seed-0001` id, is **GREEN on that same broken
  build**. That is the whole finding, demonstrated: the check that shipped could not see a merge
  that had been *entirely removed*.
- **AC-94 itself holds** on untouched product code, 5 runs of 5. There is no product defect behind
  it — which nobody could honestly say before today, because nothing had ever exercised it.

Sweep: three files seed the fake cloud; two were poisoned (`review-sync.spec.ts`,
`merge.spec.ts`), one was already clean (`hydration-chase.spec.ts` — the spec that found the trap).
Twelve further files call `configureBackend` but seed no cards.

**Track A, as reported (to be confirmed by review and by the orchestrator's own run):** unit
`98 files / 1489 passed` → `100 files / 1509 passed`, 26 skipped both sides; full e2e **250 passed,
0 failed**, twice; exit codes 0/1/2/3 demonstrated with the toolchain deliberately broken, which
is what proves the ordering `port → lock → port check → tool lookup → build → suite`. One
intermediate `247/3` run was shown to be pre-existing load flake **by running the control** — with
the fixture teardown reverted a *different* pair of tests failed. That is the right way to tell
flake from a regression and it is worth copying.

**Leads handed to the reviewer** (mine, not the implementer's): pid **reuse** making a stale lock
immortal; port-hash **collisions** between two worktrees inside a 90-port range; and the one I
rate highest — the refusal message prints `netstat`/`tasklist`, which is **Windows-only advice,
and the `e2e` CI job runs on ubuntu**.

## Questions for Lev (§13.7)

Never a block. The option already taken is part of the entry.

| Question | Option taken |
|---|---|
| **Minutes of CI (money).** The store-build job grows by a Firefox build+zip and an extension test run — roughly 1.5–2.5 minutes per push. | **Accepted.** It is the price of 26 built-bundle assertions no longer skipping silently. The alternative is leaving things exactly as `DW-116` describes them. |
| **The Firefox floor (what a user meets).** The new check may show the built code calling something newer than the declared `strict_min_version` (128) — i.e. the declared number is untrue. | **Raise `strict_min_version` to the truth** and move NFR18/CON-01/DD-33/T-72 in the same commit. Nothing is on AMO, so today it costs no user. **Chrome is the opposite:** it is published, and raising 111 silently stops updates for people who already installed (T-73) — so on Chrome the number stays and the finding comes to Lev. |
| **A second agent in the same folder can no longer start e2e.** It gets one line — busy, held by pid N since T — instead of four broken tests. | **Accepted.** If it bites, the right answer is a second worktree, not a second port: two runs in one folder are two runs of one source tree that somebody is editing. |
| **The fast CI job will still print "skipped" against 26 checks.** | **Do not silence them.** They are telling the truth — no build, no evidence — while the same suite runs for real in the neighbouring job. Silencing them restores exactly the confusion that let this go unnoticed. |

### The batch's own disease came back through its own cure, and track D's review caught it

**The single most important review finding of the batch.** My highest-rated lead was that the
freshness gates might mis-fire on a fresh Linux runner and skip silently. The reviewer proved the
**timestamps are fine** — it walked all 142 inputs the three suites guard and found none newer
than either manifest after both builds, checked `git status --ignored` for build-generated files
under `src/`, that `--frozen-lockfile` does not rewrite the lockfile, and that `wxt prepare` writes
only to `.wxt/`.

**The real hole was one level up, and simpler: nobody was reading the result.** The CI step was
just `pnpm --filter @say-again/extension test`. A skipped Vitest suite **exits 0**. Measured, not
argued: making one input newer than the build produced **six skipped suites and exit code 0** — the
step reported success. So the green tick on `extension-build` could have meant *"the icon inside
the shipped bundle matches the store's"* or *"nothing looked at the bundle at all"*, and nothing
distinguished them but one line in a log nobody opens.

That is precisely the failure this batch exists to remove, arriving inside the fix for it. **Fixed
on the branch:** the step captures its output and fails on the `acceptance: SKIPPING` shape, naming
the file that turned out newer than the build and saying plainly that the freshness rule is not
what needs fixing — whoever wrote that file after the build is. The guard is deliberately in **this
job only**: in the `ci` job there is no build by design, so a skip there is honest and stays.

Also caught: three `reason` fields in `browser-floor.builtins.json` asserted measurements that were
**false** — `.with(` was described as "already in today's bundle" and occurs **zero** times, as do
five members of the Iterator-helper family. The reasons are the one human-written half of that file
and T-74 calls the `unchecked` list an inventory; an inventory with invented measurements is worth
less than none. Rewritten with real counts and a measurement date.

**What to watch on the first real CI run** is now simpler than "look for a missing line": the
`extension-build` job must be **green**. If it is red with *"The suite ran but declined to inspect
the built bundle"*, either something on the runner writes into `packages/extension/src` after the
build (the message names the file) or one of the two builds did not happen. Worth one look:
`Test Files 101 passed` with **no** `| N skipped` tail. The `ci` job printing three `SKIPPING`
lines is correct and must not be silenced.

## Draft manual check-list for Lev (§13.9) — amend after the three reviews land

**The defining fact of this batch: it changes nothing a user can see.** `git diff 5a0e3ea..HEAD --
packages/*/src` touches only test files. So this list is about the *instrument*, plus one control
that the product did not suffer for it.

**Prepare once:** close Firefox and Slack first. Measured: one e2e run's own Chromium + runner
peaks at **0.94 GB**, and every failure seen in this batch was `Tearing down "context" exceeded
the test timeout of 30000ms` — never an assertion. Below roughly 4 GB free the machine cannot
close a browser inside the ceiling and healthy tests report as broken.

### 1. Two runs in one folder no longer destroy each other

```
cd C:\Users\flsfe\Desktop\programming\say-again-youtube-plugin
pnpm --filter @say-again/extension e2e:build
```
While it is running, open a **second** terminal and run the same command in the **same** folder.

**Must be visible:** the second one refuses in one line naming the holder — its process id, how
long it has held, and from where — and exits with code **2**. The first is undisturbed and
finishes normally. Before this batch the second run silently reset the first one's backend
mid-test and both produced nonsense.

### 2. A forgotten server from a dead session is refused, not silently shared

```
node packages\extension\e2e\fake-backend\server.mjs
```
Leave it running, then in another terminal: `pnpm --filter @say-again/extension e2e`

**Must be visible:** a refusal naming the **port**, saying no live run holds the lock, listing the
three things it could be (a stray, another worktree that drew the same number, an unrelated
program) with what to do about each — and exit code **3**. It must **never** quietly move to a
free port: sliding is how this stayed invisible for months.

### 3. The fake backend now refuses what the real one refuses

```
pnpm --filter @say-again/extension e2e -- --grep "fake backend"
```
**Must be visible:** 16 tests pass. The one worth understanding: a request with **no**
`Content-Type` at all is **refused**, because that is the exact shape a client has after somebody
removes the header — and until now the whole suite would have stayed green over it while every
translation failed for every user.

### 4. CI actually looks at the built extension — **the only step needing GitHub**

Open the pull request URL handed over with this batch and wait for the checks.

**Must be visible:** in the `extension-build` job, the extension test run reports **no `SKIPPING`
lines** and the two acceptance suites pass **23/0** and **45/0**. Before this batch those
assertions never once ran in CI — including the only check that the icon inside the shipped bundle
is the one the store shows.

**This is the step nothing local can prove**, and it is why the pull request exists before the
merge rather than after.

### 5. Control — the product itself still works

Rebuild and load as usual, open a captioned video, capture a phrase, save it, open the deck.

**Must be visible:** everything exactly as before. Nothing in this batch should be able to change
this, which is the point of checking it.

## Deferred (§13.8)

Nothing from the acceptance criteria may appear here.

| Item | Why it was deferred |
|---|---|
| `e2e:live` / `e2e:firefox` contend with `pnpm build` over `.output/chrome-mv3` and `.output/firefox-mv3` — a real, currently unmanaged collision, and a second one of exactly this batch's family. | Found by the architecture stage, outside every item's fence (§13.8 — discovery outside the fence). DD-37 states plainly that it does not address it. **To be registered as a new `DW-xx` before the checkpoint**, not silently dropped. |
| The landing-watcher leak (`land-on-moment.ts` polls every 50 ms for five minutes, and the local snapshots never satisfy its exit condition) — the third cause named in `DW-89`. | Track A's fixture teardown removes the *symptom* (the context now closes cleanly). Giving `land-on-moment.ts` a genuine exit is a change to the navigation path, which needs the live-YouTube suite to clear — outside a harness track's fence. `DW-89` keeps this half. |
| `docs/DELIVERY.md` §4 job 1 quotes stale unit-test counts — "816 as of 2026-07-27: 40 shared + 244 backend + 532 extension", while the extension alone is now 1509. | Found by track A. Already untrue before this batch, and recounting all three packages means editing the same section track D owns — a guaranteed conflict for a number that is decoration. **To be registered as a `DW-xx` before the checkpoint.** |
| `e2e/live/harness.mjs:48` still says the e2e build "points at the fake backend on :3100" — true only in the primary worktree now. | Found by track A. `e2e:live` is deliberately untouched by this batch (it uses the production build and binds no port), and this is a message string with no behaviour behind it. **To be registered as a `DW-xx`.** |
| `DW-119`'s 30-second per-test ceiling **also covers browser teardown**, and it is now the *only* remaining cause of the load-shaped failures — the other two are closed by this batch. | Found by track A. DD-37 explicitly refuses "raise the Playwright timeouts" as an answer, and changing the ceiling needs numbers from a healthy machine rather than a batch's last day. `DW-119` stays open and gets this measurement added to it. |
| **A single schema-invalid row in the cloud kills card hydration outright and for ever, and the user is never told.** Two devices: phrases saved on the phone reach the cloud fine; the laptop's deck never receives them, a card deleted on the phone stays on the laptop, and everything saved *on the laptop* still uploads normally — so nothing looks broken. No message, no badge, no hint. | Found by track C, **sharpened by its reviewer**, correctly not fixed — it is product behaviour outside a harness track's fence and the cure is Lev's call. Cause: `lib/sync/cards-api.ts:145-153` discards the **whole** list on one bad item; `sync-engine.ts` then reports the pass as `status: 'flushed'`, i.e. **successful**, so nothing retries differently, for ever. Only traces: a `console.warn` in the service worker and a `backend_contract_mismatch` event — both ours, neither theirs. **The reviewer's addition is the important part: such a row does not appear by accident.** The server writes cards through the *same* shared schema, so the realistic path is a **version skew at rollout** — the extension ships a stricter schema (a new required field) while old rows in the database lack it. That makes this a **release risk that hits every user with old rows at once**, not a rare mishap. **And it kills the obvious fix:** skipping bad rows is *worse*, because `hydration-merge.ts` treats the cloud list as authoritative membership — a skipped row would be **deleted from the device**, turning a contract error into silent data loss. The honest cure is to keep refusing and **say so on screen**, beside the existing "Not synced" / "Server problem" lines. A cheap half worth doing first, alone: put the failing **field name** and the total row count into the analytics event (never the phrase text — AC-102), so a version skew is caught on the release graph instead of by one person's complaint a month later. **To be registered before the checkpoint — as a `KI-xx` for the user-visible symptom plus a `DW-xx` for the fix.** |
| **`unchecked` is permanent, and one guarded use today disables a name for ever.** `Error.captureStackTrace` is genuinely guarded in today's bundle (`"captureStackTrace" in Error ? … : () => {}`, verified in both targets), so it is correctly not scanned. But if a library tomorrow calls it **unguarded**, a Firefox 128 user — our declared floor — gets an extension that installs and dies on first mount, and CI stays green because the name is never searched. | Found by track D's reviewer. The design has only two states, "always scan" and "never scan"; the fix is a third — `scan` with a `guardedBy` form subtracted from the matches, so an **unguarded** occurrence is still a violation. That is a change to DD-35's decision and costs design thought, not review time. **To be registered.** |
| Several `unchecked` names are **above** the Chrome floor and have **zero** matches in today's bundle — `Set.union`/`.difference`/`.intersection` and `Iterator.take`/`.drop`/`.toArray` (Chrome 122), `ArrayBuffer.transfer`/`.detached` (114), `Uint8Array.toBase64`/`.toHex` (140). | Found by track D's reviewer: they could be scanned for free today and would close real gaps above the floor. Not taken, because it reverses a DD-35 decision and that document would have to be rewritten. **Worth reconsidering in one pass together with the entry above. To be registered.** |
| `e2e/redesign-cards-panel.spec.ts:129` seeds the storage version as `v: 1` while `seedCards` writes `3`. | Found by track C's reviewer. It is the very trap `COVERAGE.md` warns about — the storage migration runs over the fixture on read, so the test may assert against something other than what it seeded. No visible effect today (the migration is nearly empty for those fields), and it is another spec's surface. **To be registered.** |
| The fake backend does not enforce the real backend's **16 KB body limit** (`packages/backend/src/app.ts:108` answers an oversized body `400 validation_failed`). | Found by track B. Exactly the same disease it was commissioned to cure, one route along: a client that grows an oversized payload — a very long phrase, a bulk merge that grew — is refused in production and waved through by the entire suite. Outside the item's fence. **To be registered.** |
| The fake backend **never rate-limits**, so no spec can exercise what the extension does when the real backend answers `429 rate_limited`. | Found by track B. Unlike the body limit this is a **missing capability**, not a looseness, so the fix is a scriptable mode in the control API plus a spec — design, not a one-line rule. **To be registered.** |
| `merge.spec.ts` declares in a comment that local convergence to 100 cards "cannot be checked in an e2e window because hydration is alarm-driven". | Found by track C: that was only half true — the ids were broken, so hydration was not running **at all**. Now that it does run, the claim is checkable and the comment is wrong. Left alone because it is another test's scope and fixing it is growth. **To be registered.** |
| The **reverse** of AC-94 — a newer *cloud* rating beating a local one — is verified through the fake's own state, i.e. the server applying its rule, never through `mergeSrsState` on the device. | Found by track C. Unit tests cover it; e2e does not. Recording it so nobody reads "AC-94 is now proved" as covering both directions. **To be registered.** |
