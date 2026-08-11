# Batch journal — batch/config-and-stack-audit

**Opened:** 2026-08-11
**In it:** One tuning-config home for the project's adjustable constants, plus a stack best-practices audit of extension + backend and the behaviour-preserving fixes it justifies

Working state for THIS batch only, and only while it is open (`DEV_RULES.md` §13.12). It is
deleted at close-out — `node scripts/batches.mjs finish` — so nothing here survives into
`main`. Anything that deserves to outlive the batch is not journal material: a decision goes
to `decision-log.md`, a debt to `deferred-work.md`, a defect that shipped to
`known-issues.md`, a requirement to `docs/`.

Keep it current as work moves. This file is what survives a lost context — if it is stale, the
batch's state exists nowhere.

## Intake (§13.3)

One source only: Lev's message of 2026-08-11 — *"walk the backend and the extension, see what
technologies are used, read their docs through their MCP or context7, look at best practices,
review our codebase and do a refactor — one of the things that must come out of it is a
configuration file collecting the project's tuning constants, e.g. the margin of the
highlighted phrase."*

`prod-reports/` is empty (README only). The extension is not public, so there are no user
complaints. Nothing else enters this batch (§13.10).

## The scope call the orchestrator made, and why

"Do a refactor" is unbounded, and this codebase is 250-odd files in which every constant
already carries a paragraph of rationale. Three fences were set at intake, before anything was
distributed:

1. **The batch is behaviour-preserving.** Nothing a user can see changes. That is the
   acceptance bar for every item, which is also what keeps Lev's manual pass short (§13.10.2):
   the whole check-list is "prove nothing moved".
2. **A tuning home, not a constants dump.** Only the knobs a human turns by eye or by
   judgement move. DOM selectors, message-channel names, storage keys, RPC names and schema
   versions stay where they are — a selector inside a file called "tuning" invites somebody to
   tune it.
3. **The stack audit fixes only what it can prove.** A documented, deliberate deviation
   (`dd.md` DD-01…DD-37) is not a finding. Anything the audit finds that is NOT
   behaviour-preserving is written down and deferred, not done here.

## Baseline (batch cut from `main` @26f8ed8)

Taken before any change, so "behaviour-preserving" is measurable rather than asserted:
`pnpm -r typecheck` green · `pnpm -r test` green · `pnpm test:scripts` green, **176 passed**.

**The extension baseline was first recorded as 1526 passed / 27 skipped. That number was wrong, and
the way it was wrong is the point.** Three acceptance suites — `browser-floor`, `build-targets`,
`store-icon` — are `describe.skipIf`-gated on a built artifact that is **newer than its own inputs**,
and each watches a different input list (`browser-floor` watches all of `src/` plus `wxt.config.ts`,
`package.json` and the lockfile; `store-icon` watches the icons and `wxt.config.ts` but **not**
`package.json`). Nothing had been built, so 26 checks about the manifest, the packaging, the shipped
icons and the bundle's JavaScript floor were inert while the run reported green. Switching a branch or
running `pnpm install` is enough to make `package.json` newer than a build and silence two of the three.

**The true baseline, taken with `build`, `build:firefox`, `zip` and `zip:firefox` all run first:
1552 passed / 1 skipped.** Every suite number quoted from here on — in this journal and at the
checkpoint — is taken that way, and is quoted **with its skipped count**, because a passed count on its
own cannot distinguish "everything ran" from "26 things declined to".

**CI does not have this hole, and it is worth being exact about that** rather than reporting a gap
that does not exist. `.github/workflows/ci.yml`'s `ci` job does run `pnpm -r test` with nothing built —
but the `extension-build` job builds both targets *and* both archives, re-runs the extension suite over
them, and then **greps its own output for `acceptance: SKIPPING` and fails the job if it finds one**.
That guard is already there, with a long comment explaining the exact defect it was written for. What
has no such guard is the **local** run — a track's, and the batch branch's own §13.2 run, which is what
this batch offers as its proof. Recorded as `DW-154`.

## Research stage — done, 2026-08-11

Three read-only agents, in parallel, on the batch branch. Reports are working state and live outside
the repo (session scratchpad, `scratchpad/audit/`): `constant-inventory.md`,
`extension-stack-audit.md`, `backend-stack-audit.md`. Anything from them that deserves to outlive the
batch goes to `deferred-work.md` or `dd.md`, never to this journal.

**Docs were read through MCP, not from memory**, as `CLAUDE.md` requires: context7 for WXT, Vue, Pinia,
reka-ui, Vitest, Hono, jose, stripe-node, @google-cloud/translate; the Supabase MCP for Supabase; the
Zod v4 MCP for the Mini API.

## Items and acceptance

| # | Item | Acceptance — the observable behaviour that decides it | Track |
|---|---|---|---|
| A | The tuning-config home | Every value in the agreed set has exactly ONE definition site, inside the tuning home, with its rationale comment intact. Every current value is byte-identical to today's — this is a move, not a retune. `pnpm -r typecheck` green, `pnpm -r test` green with the same 1526 passing extension tests, `pnpm test:scripts` green, the e2e suite green. Public interface: the architect's DD (see below). | A — wave 1 |
| B | Backend stack hygiene | The five documented deviations the vendors' own docs name (jose `algorithms`+`issuer`, Hono `HTTPException` in `onError`, `createMiddleware` context typing, one shared Zod-issue formatter instead of four copies, Supabase `detectSessionInUrl:false`) are closed. No endpoint's request or response contract changes; every existing backend test passes with its assertions untouched. | B — wave 1 |
| C | Close the `.vue` typecheck gap | `pnpm --filter @say-again/extension typecheck` type-checks all 22 SFCs (8 783 lines that `tsc` currently never reads) and is green — which requires resolving the five real type errors `vue-tsc` finds today. CI gains the same coverage. The dead `lucide-vue-next` dependency is gone. Nothing a user sees changes. **Also carried, and named here because it was NOT in the acceptance when the track was briefed: nine template refs were modernised to Vue 3.5's `useTemplateRef()`**, in `CardsPanel`, `FirstRunLanguageWindow` (×2), `ReviewPlayer`, `RollingSubtitles`, `SettingsWindow` (×2) and `SubtitleReel` (×2). It is the only change in this batch to files Lev will look at with his own eyes, so the check-list must not be silent about it. Proven unnecessary for the acceptance (reverting all seven SFCs to base still yields exactly the five predicted errors, none of them in the four files touched only for this) and proven safe site by site: every ref name matches its `ref="…"` attribute character for character, none sits inside a `v-for`, none is assigned to, and the one `defineExpose` case is read-only at both consumers. Not reverted, because the revert is seven more edits and a full re-run for zero product difference. | C — **wave 1** |
| ~~D~~ | ~~Light-theme legibility of the soft accent~~ | **Dropped — the premise was false.** See below. | — |

## Two corrections the architecture stage made to the orchestrator's slicing

**1. Item D is dropped; its premise did not survive checking.** The inventory sweep inferred that five
hardcoded `#8cc8ff` sites go illegible in light theme, because the token they restate swaps to
`#3ea6ff` there. Checked against the spec instead of inferred: `srs.md` **AC-80** requires every one of
those surfaces to stay dark in *both* YouTube themes, and `theme-tokens.css` is imported by
`content/App.vue` and `content/DashboardApp.vue` and by nothing else — so `AuthPage` and `UpgradePage`
cannot see `--sa-accent-soft` at all, and are not shadow roots, so the file's `:host, [data-sa-theme]`
selector would not match them even if it were. **Substituting the token there would have resolved to
nothing and lost the colour** — the "fix" was the bug. The five sites are duplication, not a defect, and
go to the deferred register with the rest of the token sweep.

Where a real light-theme risk would live, if there is one, is the surfaces that *do* theme and hardcode
`#fff`: `CardsPanel.vue:512,533,581`, `ReviewSheet.vue:376`, `SettingsWindow.vue:400`. Some are
white-on-blue-button and correct in both themes. Telling which is which needs eyes on a light render,
not a grep — routed as discovery, not work.

**2. The waves are swapped: C runs first, A second.** The original order had Track A editing `.vue`
files in the same batch that discovered `.vue` files are typechecked by nothing. Reversed, the net goes
in first and Track A can then move and rename freely — which is what lets the tuning home ship
**complete**, including the strip's font sizing, the single most visible knob in the codebase. The
compromise the architect had written for the briefed order (`T-75`, "the home ships without the
`<script setup>` values") is therefore deleted rather than shipped: a trade-off row describing a
compromise we did not take is a lie in the register. `DD-38` was amended in three places to match, and
`node scripts/registers.mjs` is green.

The cost, stated: the headline deliverable lands in the second wave, behind a tooling change nobody
asked for.

## Routing of discovery (§13.3 — found, not commissioned, therefore NOT built here)

The batch does not grow (§13.10.1). These go to the registers and to Lev at the checkpoint. The first
three are serious enough that they are being told to him immediately rather than held.

| Finding | Where | Routed |
|---|---|---|
| Per-IP rate limiter bypassable with one caller-supplied header — defeats the OTP brute-force guard | `backend/src/http/middleware/rate-limit.ts:44-57` | DW, **security**, next batch's first item |
| Stripe webhook writes subscription status with no ordering guard — a retried stale event can restore Pro to a cancelled account | `backend/src/services/subscription-service.ts:220-225` | DW, **money** |
| `POST /cards/bulk` caps the body at 16 KB but the client may send 100 cards ≈ 68 KB — sign-in merge fails forever above ~24 cards, and the hydrate then wipes signed-out cards | `backend/src/app.ts:62` vs `shared/src/cards.ts:125` | DW, **data loss** |
| Eleven `role="button"` elements have no `tabindex`; "Go Pro" and "Sign in" are unreachable by keyboard | 6 components, listed in the audit | DW, accessibility |
| Four `role="dialog"` surfaces have no focus containment; the one Reka switch has no accessible name | `SettingsWindow`, `FirstRunLanguageWindow`, `ReviewSheet`, `CapturePopup` | DW, accessibility |
| `tsconfig` uses `moduleResolution: bundler` for a service with no bundler — an extensionless import compiles green and crashes at container start | `backend/tsconfig.json`, `shared/tsconfig.json` | DW |
| No `SIGTERM` handler — Cloud Run cuts in-flight requests on every deploy and scale-in | `backend/src/index.ts:153-164` | DW |
| The rest of the design-token sweep: ~85 hardcoded colours restating `theme-tokens.css`, four different success greens, a `.tip` block triplicated and already drifted | ~15 components | DW |
| `CardsPanel.vue:318` defaults the `email` prop to a real personal address, compiled into the shipped bundle | `CardsPanel.vue:318,320,322` | fast-fix, queued behind the batch (§13.11) |
| The free-tier limit `100` written down nine times outside `FREE_CARD_LIMIT`; OTP length `6` seven times; `password.length >= 8` three times | listed in the audit | DW |
| `jose` 5→6 and `vitest` 2→4 are each behind; `pinia` is two majors behind | `packages/*/package.json` | DW |

## Out and back

Who holds what, and what came back. A returned item names the track it went home to and why.

| Track | Sent out | Returned | Reason |
|---|---|---|---|
| `chore/backend-stack-hygiene` (wave 1) | 2026-08-11 | 2026-08-11, round 3 | **APPROVED at review.** Sent home for one line only — the `Updated:` date in `packages/backend/README.md`, whose content it changed (`DOC_RULES` rule 1). The review's other three findings are all shared documents and are the batch branch's, not a track's (§13.2 duty 3). |
| `chore/backend-stack-hygiene` (wave 1) | 2026-08-11 | 2026-08-11, round 2 | **The orchestrator's surface list was wrong, not the work.** Finding 3 (Hono context typing) named `cards.ts` and `profile.ts` and missed `billing.ts:13,28`, which carries the identical local `Variables` type and the identical cast — so the finding was reported closed while one of its three consumers still had it. Sent home with `billing.ts` added to its surface, plus the single type annotation at `app.ts:50` that makes the finding close rather than appear to: with a bare `MiddlewareHandler` there, `Variables` is erased at the seam and the dropped casts are proved safe only by each router's own generic. `app.ts` stays fenced otherwise — `MAX_BODY_BYTES` and the exemption list are `DW-147`. |
| `story/tuning-config-home` (wave 2) | 2026-08-11 | 2026-08-11, round 2 | **SENT HOME — the fourth empty guard of this batch, and the sharpest.** The move itself was called exemplary before anything was listed (48 of 48 values byte-identical *including expression form*, verified by a method independent of the author's: he read all 1391 diff lines and established that no added line contains a numeric literal at all, so a transposed digit was structurally impossible; one definition site each, no shims, no orphaned comments, the closed list honoured, +13 tests and not one existing `it` added or removed). It went home because `tuning.invariants.test.ts:206` matched `/periodInMinutes:\s*(\d+)/` against `background.ts` and the **first match in that file is a comment at line 76**, not the real `alarms.create` at line 81. Proved by two opposite mutations: changing the real alarm left the test green; changing only the prose made it fail. It passed at all only because all three numbers in that file happen to be 1. Returned with the pattern anchored to the alarm's own name and an exactly-one count — **and the author then found the same defect one layer down in the shared `readNumericConst` helper**, which sat under three of the thirteen cases, and fixed it at the root by reading comment-stripped source with the line count preserved. **Re-reviewed and APPROVED**: the reviewer re-ran its own two mutations and found the polarity now correct, ran 26 more (all 13 cases still bite; a commented-out declaration is ignored in both TypeScript and CSS; the one pathological construction it could build gives a *loud* refusal naming the file rather than a silent wrong number; the line-count-preserving strip reports true line numbers, checked against a real line 301). It also ruled that "never read a comment" is the right permanent property for that file — a coupling whose other half exists only in prose is not a coupling. **Merged.** A third round then took one README sentence home (see below). |
| `story/typecheck-vue-sfcs` (wave 1) | 2026-08-11 | 2026-08-11, round 2 | **APPROVED conditional on two fixes, both on its own branch.** (1) Its repair of the `package.json` golden guard was confirmed a genuine repair — the old `not.toContain('&&')` rule could never have admitted any legitimate `typecheck` replacement, because `wxt prepare &&` has to survive — **but it overshot by exactly one command**, and the reviewer proved it by mutation rather than argument: restoring a second step to `e2e:build` is caught by the old rule and passes under the new one. The flat rule was a ratchet; measuring each command against its own history resets it for the one entry already reduced. Fix: a frozen `EXEMPTION_STEP_CAP` table, plus a comment that stops claiming a lock it no longer has. (2) Nothing asserts the net is actually **over** the SFCs — the golden string guards the checker's *name*, not what it checks, so one `exclude` pattern would empty the program with the command byte-identical and CI green. The `lucide-vue-next` references in `dd.md` DD-08 and `srs.md` A-10 were the review's third finding and are **not** the track's: shared documents, fixed on the batch branch (§13.2 duty 3). |

Both wave-1 tracks are in review as of 2026-08-11. Wave 2 (`Track A`, the tuning home) is **not cut
yet** and deliberately so: it must be cut *after* `story/typecheck-vue-sfcs` merges into the batch, or
it would move constants out of `.vue` files with no typecheck watching — which is the whole reason the
waves were swapped.

## A deviation from §13.6, stated rather than done quietly

**Neither wave-1 track had a separate `test-author`.** In both, the `story-dev` agent wrote its own
tests. §13.6 is explicit that this is not how a track runs, and its reason is exactly the risk that
materialised here: the backend track chose `algorithms: ['ES256','RS256']` for JWT verification **and
then wrote the tests that assert that choice**. A test author who never saw the implementation would
have had to derive the acceptable algorithm set from Supabase itself.

**Why it happened:** both items are behaviour-preserving refactors whose primary acceptance is "the
existing suite still passes with its assertions untouched", so there was little for a test author to
write from — and for Track C, literally nothing: its test *is* the typecheck. That reasoning holds for
Track C and **does not hold** for the backend track's JWT pin, which is a genuinely new assertion on
the auth path.

**The compensating control, and it is a weaker one:** the adversarial reviewer has been told, in
writing, not to trust the algorithm choice or its tests, but to verify against the **live JWKS of both
the dev and prod projects** through the Supabase MCP and against the live discovery document. That is
independence after the fact rather than before it. If the reviewer confirms the set, the risk is
closed; if it cannot, the track goes home and a `test-author` runs properly.

## Two errors the orchestrator made, corrected here rather than left standing

**1. Both wave-1 tracks were told they could fix "the docs your own change invalidates (§7.2)", and
`dd.md` was named.** That instruction was wrong: §13.2 duty 3 puts the *shared* documents — `dd.md`,
`srs.md`/`urs.md`, `ux.md`, `considerations.md`, `DELIVERY.md`, the maps and the deferred register — on
the **batch branch**, precisely because they have one definition site and two tracks editing them
concurrently produce contradictions plus a merge conflict that hides them. Both tracks duly edited
`docs/mvp/dd.md` — Track B in §5.2, Track C in DD-38's rationale. Different sections, so a clean merge
is likely, but "likely" is what the rule exists to remove. **The edits stand and are correct; the
conflict must be verified by hand at the merge, and every remaining shared-doc fix from either review
is taken here.**

**2. When the backend track was sent home, it was told that annotating `app.ts:50` as `RequireAuth`
makes the seam type-safe. It does not.** Hono declares `MiddlewareHandler<E extends Env = any>`, so a
bare `MiddlewareHandler` still assigns freely into `RequireAuth` — measured by the reviewer, and every
route test passes exactly such a value with typecheck green. The annotation documents intent, costs
nothing, and is worth keeping; it proves nothing. What genuinely improved is
`createMiddleware<{ Variables: AuthVariables }>` in `require-auth.ts`, which makes `c.set('userId', …)`
compiler-checked inside the middleware. The dropped `as string` casts are safe because each router
declares `new Hono<{ Variables: AuthVariables }>()` — the same *declaration* the cast used to be, not a
proof. Recorded so nobody later reads the seam as guaranteed.

## Wave 2 is merged. THE BATCH IS COMPLETE. Integration state, 2026-08-11

All three tracks are in. Numbers below are the ones to quote at the checkpoint; each is taken on the
batch branch with **both targets and both archives freshly built and no stale archives present**, and
each is quoted **with its skipped count**, because a passed count alone cannot tell "everything ran"
from "26 things declined to" (`DW-154`, `DW-155`).

| | result |
|---|---|
| `pnpm -r typecheck` | green — and the extension's is now `wxt prepare && vue-tsc --noEmit`, so for the first time it includes all 22 SFCs |
| `packages/shared` | **40 passed / 0 skipped** |
| `packages/backend` | **562 passed / 0 skipped** (baseline 542; +20 added, none weakened) |
| `packages/extension` | **1568 passed / 0 skipped** (baseline 1555 measured the same way; +13 = the invariant suite) |
| e2e, built extension in real Chromium | **267 passed**, 10.0 min |
| `pnpm test:scripts` | **176 passed / 0 failed** |
| `node scripts/registers.mjs` | ok |

**The e2e run above is the one that matters and it was taken AFTER the tuning move landed**, on the
merge commit of `story/tuning-config-home` — not the earlier 267 recorded further down, which was a
deliberate pre-wave-2 run to isolate blame. Both produced 267; they are two different runs. Saying so
explicitly because the integration review could not tell them apart from the repository, and the
constants that moved are exactly what the e2e suite exercises: settle waits, replay, landing.

`pnpm test:scripts` and `node scripts/registers.mjs` were additionally re-run on the final commit
after the last register edits, since those two are the only gates a documentation-only commit can move.

**The live-YouTube run (§13.2 duty 2) is done: `4 passed, 0 failed, 0 inconclusive`**, production build,
main worktree, real youtube.com. It is the run with no substitute — the page snapshots the 267 e2e
tests use contain no YouTube router, no embedded player and no advertising, so a whole class of
behaviour is invisible to them, and it is precisely the class whose constants moved. What it actually
exercised, in order: the real sniffer captured a live `/api/timedtext` body (963 + 9 190 + 32 623
bytes) and the strip drew from it after 13 s; a drag on that live strip opened the capture popup; a
deck jump to another video **waited out a real advertisement** (`ad=true` observed mid-wait) and landed
held-paused at 120 s; and an abandoned jump did not yank the viewer 30 s later. Those four cover the
five `LAND_*` values, the settle timings, the sniffer's retry budget and the strip's sizing — the most
load-bearing part of what moved.

**The card-limit atomicity probe is deliberately NOT run, and here is the evidence rather than the
assertion.** `packages/backend/README.md`'s trigger list is "a diff that touches the enforcement
path". The only enforcement-path file in this batch's diff is `app.ts`, and its entire non-comment
change is two lines:

```
-import type { MiddlewareHandler } from 'hono'
+import type { RequireAuth } from './http/middleware/require-auth.js'
-  requireAuth: MiddlewareHandler
+  requireAuth: RequireAuth
```

`cards-service.ts`, `cards-repository.ts`, `profiles-service.ts` and `supabase/migrations/` are
untouched, and `MAX_BODY_BYTES` and the body-limit exemption list were fenced off all batch and
verified unchanged at every merge. A probe run here would prove something true and unrelated.

## Wave 1 was merged first. Its own integration state, 2026-08-11

`pnpm install --frozen-lockfile` clean · `pnpm -r typecheck` green (the extension's is now
`wxt prepare && vue-tsc --noEmit`) · `pnpm -r test`: shared **40**, backend **562**, extension
**1555 passed / 0 skipped** · `pnpm test:scripts` **176** · `node scripts/registers.mjs` ok.
`docs/mvp/dd.md` was edited by both tracks and auto-merged without conflict — verified by hand,
since §13.2 says it should not have been edited by either.

**e2e on the integrated wave 1: 267 passed, 10.4 min**, run on the batch branch in the main worktree
against the built extension. Run *before* wave 2 rather than only after it, deliberately: it is cheap
insurance that isolates blame. If the suite goes red once the tuning move lands, this result says the
cause is the tuning move and not something wave 1 left behind.

Getting the extension to **0 skipped** took a third finding, and it is worth stating because it is
the same disease in a third disguise: `build-targets.acceptance.test.ts:668` resolves the Firefox
archive with `readdirSync(...).find(name => name.endsWith('-firefox.zip'))`, which takes whichever
entry is listed **first** — and `.output/` still held `say-againextension-1.1.0-firefox.zip` from
2026-08-08 beside the new `1.2.0` one. So the check compared against a three-day-old archive,
declared the build stale, and skipped **while printing an instruction to run the very command that
had just been run**. Deleting the three `1.1.0` archives and changing nothing else moved the suite
from `1554 / 1` to `1555 / 0`. Registered as `DW-155`; the version in the filename means a new
archive never replaces the old one, so the check gets more wrong with every release rather than
self-healing. A fresh CI runner has one archive and is unaffected — which is exactly why it survives
only where a human reads the result.

`DW-156` was registered alongside it: `InPlayerDeck.vue` is imported by nothing, which is why it was
the single casualty when the guard was mutation-tested — `exclude` filters only the root set, and the
other 21 SFCs stay in the program via imports. An SFC can therefore leave the typecheck with no
configuration change at all, and the new guard cannot see that shape; it says so itself.

## Measurements taken along the way

**Five extension tests skip in a track worktree that do not skip in the main one.** The batch branch
reports **1526 passed / 27 skipped**; `chore/backend-stack-hygiene`'s worktree reported **1521 / 32**,
same total of 1553, on a branch that touches no extension file. If a test can silently skip depending
on which worktree it runs in, then "the suite passed" means one thing in a track and a different thing
on the batch branch — and this batch's entire proof of behaviour preservation is the suite. The track
was asked to identify the five and report, not to fix them. **RESOLVED, and the answer was bigger than
the question.** It is not five tests and it is not the worktree. Three acceptance suites are
`describe.skipIf`-gated on a built artifact being newer than that suite's own input list, and the three
lists differ — `browser-floor` watches all of `src/` plus `wxt.config.ts`, `package.json` and the
lockfile; `store-icon` watches the icons and `wxt.config.ts` but **not** `package.json`. Measured:
nothing built → **32** skipped; after `pnpm build` alone → **18**; with both targets and both archives
→ **1**; and that last one was a fourth mechanism again (`DW-155`), after which it is **0**. The
five-test gap was simply a build state in which `store-icon` considered itself fresh and the other two
did not, which a branch switch or a `pnpm install` is enough to produce. Registered as `DW-154` and
`DW-155`. The practical consequence for this batch is written into the integration-state table above:
every quoted number is taken after building both targets and both archives, and is quoted with its
skipped count.

## Questions for Lev (§13.7)

Never a block. The option already taken is part of the entry.

| Question | Option taken |
|---|---|
| **Did you actually SEE something wrong in light theme?** The five `#8cc8ff` sites are on surfaces `AC-80` requires to stay dark, so nothing there can be illegible. If a light-theme problem was really observed, it is on a different screen — the cards panel, the review sheet or the settings window — and needs naming. | Changed none of them; dropped item D. If Lev names the screen, it becomes an item of the next batch, not this one. |
| **How far does "refactor" reach?** The audit found far more than a batch can hold, including three defects (security, money, data loss) that are not refactors at all. | Kept the batch behaviour-preserving and routed every defect to the register instead of fixing it here, per §13.3 and §13.10.1. The three serious ones were reported immediately rather than held to the checkpoint. |
| **The headline deliverable now lands second, behind a tooling change he did not ask for.** | Took the swap anyway: it is what makes the tuning home complete rather than missing its most visible knob. Reversible — if he would rather have the config file first and incomplete, the batch can be re-cut. |

## Deferred (§13.8)

Nothing from the acceptance criteria may appear here — and nothing does. Every row below is
**discovery**: found along the way, outside the fence of any commissioned item, and therefore routed
rather than started on (§13.3). The batch's own four items all shipped complete.

Two classes are listed separately above under "Routing of discovery", because they are not this
batch's deferrals at all — they are defects the audit found in code nobody commissioned it to change.
This table is the work this batch itself created or uncovered and chose not to finish.

| Item | Why it was deferred |
|---|---|
| **`DW-154`** — a local suite run has no guard against silently skipping 26 of its own checks, though CI's `extension-build` job has exactly that guard | The fix is a new repo-root script, which is tooling work outside every item's fence. The batch worked around it by building both targets and both archives before every quoted run — a discipline, which §12 says is not an implementation. |
| **`DW-155`** — the Firefox-archive check reads whichever archive lists first, so one leftover zip from an older version silences it permanently | Found while chasing `DW-154`, in a test file no item owns. It costs a real fix in `build-targets.acceptance.test.ts`, and that file had already been opened once this batch by a different track. |
| **`DW-156`** — `InPlayerDeck.vue` is imported by nothing, and that is the one shape the new typecheck guard cannot see | Two separate questions (is the component dead, and should the guard read `vue-tsc --listFiles`), neither answerable inside the item that surfaced them. The stronger guard costs ~35 s against a 22 s suite and belongs in a different CI job. |
| **`DW-157`** — `MAX_REPLAY_ATTEMPTS` moved into the tuning home; the `500` ms interval it multiplies did not | The interval was not on the interface fixed before fan-out, and a batch does not grow (§13.10.1). The tuning entry names the other half out loud, which is honest but is a warning rather than a mechanism. |
| **`DW-158`** — the register guard keeps a hand-written copy of the "next free id", bumped by hand three times in this batch alone | It is a change to a guard script with its own test, made while that guard was the thing checking this batch's own register edits. Fixing a guard from inside the work it is guarding is the one shape §12.1 treats as a bootstrap problem. |
| The `~85` remaining hardcoded colours restating `theme-tokens.css`, four different success greens, and the triplicated (already drifted) `.tip` block — **`DW-151`** | The largest visual-risk change in the audit: ~15 components, in a product whose visual review is Lev's and cannot be parallelised (§4.5). Not behaviour-preserving in the way the rest of the batch was. |
