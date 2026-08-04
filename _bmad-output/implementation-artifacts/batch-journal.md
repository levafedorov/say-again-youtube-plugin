# Batch journal — batch/cws-release-automation

**Opened:** 2026-08-04
**In it:** CI builds and uploads the extension bundle to the Chrome Web Store draft; the publish button stays Lev's

Working state for THIS batch only, and only while it is open (`DEV_RULES.md` §13.12). It is
deleted at close-out — `node scripts/batches.mjs finish` — so nothing here survives into
`main`. Anything that deserves to outlive the batch is not journal material: a decision goes
to `decision-log.md`, a debt to `deferred-work.md`, a defect that shipped to
`known-issues.md`, a requirement to `docs/`.

Keep it current as work moves. This file is what survives a lost context — if it is stale, the
batch's state exists nowhere.

## Intake (§13.3)

Lev's message, 2026-08-04, verbatim in substance: *CI may build and upload the bundle; the
publish button stays mine.* `prod-reports/` holds only its README — no production defects
feed this batch. The extension is `unlisted`, so there are no user complaints yet either.

Two facts that shaped the scope, both established before the batch was cut:

- **`scripts/build-release.mjs` holds the production values as constants in the file**
  (`BACKEND_URL`, `STRIPE_PAYMENT_LINK`) — deliberately, because both are public by nature
  (the header of that file argues it). So CI needs **no build secrets** to produce the real
  store zip; it only needs credentials for the upload itself.
- **A store item has one draft** holding package *and* listing metadata, submitted as a unit
  (`docs/DELIVERY.md` §6.6). That is the mechanical reason upload and publish are split here,
  not only the authority reason.

## Items and acceptance

| # | Item | Acceptance — the observable behaviour that decides it | Track |
|---|---|---|---|
| 1 | **Release workflow: build in CI, upload into the draft, never publish** | A `workflow_dispatch`-only workflow that (a) builds the store zip by running `pnpm release:extension`, so every §6.2 guard applies unchanged — a build that lost a value **fails the job** rather than uploading; (b) uploads that zip into the item's draft through the Chrome Web Store API; (c) **never calls publish** — no code path in the repo can submit for review, and that is asserted by a test, not by reading; (d) prints the resulting draft state so the log says what happened without opening the dashboard; (e) fails with a plain-language message, naming the fix, when a credential is missing, when the version was already uploaded, or when the API rejects the package. Missing credentials must fail **before** the build, not after it. | `story/cws-upload-workflow` |
| 2 | **The CI canary stops lying** | `ci.yml`'s `extension-build` job today builds against `https://prod-backend-not-configured.invalid` and its comment calls the result "the exact artifact Lev uploads" — which item 1 makes actively dangerous, since there would then be two zips and the wrong one is the downloadable one. After this item there is exactly **one** way to produce an uploadable zip, the job's comment states what its artifact really is, and no job produces a bundle that looks uploadable and is not. Fixed here rather than deferred because item 1 is what falsifies the current text (§7.2). | `fix/ci-canary-zip` |

**The contract where the two tracks meet:** track 1 adds `test:scripts` to the root
`package.json` and the tests it runs; track 2 adds the `pnpm test:scripts` step to `ci.yml`.
Neither half exists on the other's branch — by design, so their surfaces stay disjoint (§4.1).
They meet on the batch branch, and the integration review is where that join is checked.

**Architecture (§13.5) ran here, on the batch branch, before fan-out**, and its output is
`docs/DELIVERY.md` §6 item 6 (commits `413e442`, `640bbb3`) plus the public interface below.
No `DD-xx` was written: the `dd.md` register is product architecture, and delivery design has
its own rulebook — `DELIVERY.md` is where a future reader would look for this.

**A second tightening, 2026-08-04, and this one is money.** The archive inspection asked only
one of the two questions `build-release.mjs` asks: it verified the backend origin and **not**
that the Stripe payment link is present in the built JS. Found by the independent test author,
by running: an archive with the production origin and no payment link anywhere is accepted and
uploaded. The flow — someone hand-builds mid-week with the production URL but without the
payment-link variable, someone later runs `release:upload` standalone, the store **publishes
it** because nothing here is visible to a reviewer, and every installed user's Upgrade button
answers "temporarily unavailable" with no log anywhere saying so. Of the two failures this is
the one `build-release.mjs`'s own header calls the worse, for exactly that reason. §13.8 makes
money non-deferrable, so it is being closed in the same style — a coarse, value-independent
check — together with the third guard the uploader was also missing, a `trycloudflare.com`
tunnel surviving **inside the code** while the outside origin looks production-correct.

**Item 1's acceptance gained one clause after distribution, from the adversarial review —
recorded here because §13.4 says acceptance is written first, and a silent addition would make
that rule a formality.** The clause: *the archive is opened and inspected before anything is
sent; one not built by the release command — its extension asking for a developer's machine
rather than a real public backend — is refused with nothing sent at all, not even the token
exchange.* Legitimate as a tightening rather than growth: without it item 1 delivers a path
that silently ships a debug bundle to the store, which §13.8 forbids leaving. The independent
test author was told the new behaviour **as behaviour** and asked to judge it, not merely
accommodate it, so the §13.6 separation survives the change.

**Public interface (§13.4), fixed before distribution:**

- `scripts/cws-upload.mjs` — CLI, run from the repo root. `--dry-run` validates credentials
  and locates the zip without calling the API. Reads `CWS_CLIENT_ID`, `CWS_CLIENT_SECRET`,
  `CWS_REFRESH_TOKEN`, `CWS_ITEM_ID` from the environment; takes the newest `*.zip` in
  `packages/extension/.output/`. Exits `0` on a staged draft, non-zero with a one-paragraph
  human message otherwise. Exposes no publish path at all.
- `.github/workflows/release-extension.yml` — `on: workflow_dispatch` only, mirroring
  `deploy-backend.yml`: the button *is* the gate. Secrets are repository secrets named exactly
  as the env vars above.

**Out of scope, and why:** automatic version bump and changelog-from-commits
(`docs/DELIVERY.md` §6.6's first table row) — Lev asked for build-and-upload, and a batch does
not grow (§13.10). The workflow instead fails clearly when the version was already uploaded.
Recorded in Deferred below.

## Out and back

Who holds what, and what came back. A returned item names the track it went home to and why.

| Track | Sent out | Returned | Reason |
|---|---|---|---|
| `fix/ci-canary-zip` | 2026-08-04, implementation | complete — `53856dc` | — |
| ↳ same track, 2nd pass | review findings 4 + 5a sent home | complete — `a6a732c` | Comment overstated the result ("one source" → one *command*); and it credited the script for closing a hole the empty runner workspace closes, so a future `.output` cache would silently disarm it |
| `story/cws-upload-workflow` | 2026-08-04, implementation | complete — `eb58a40` | — |
| ↳ same track, 2nd pass | test-author findings A + B sent home | complete — `ddc398d`, `19592ab` | A wasted second run after a status-check failure; and `run(options = {})` hides its own dependency names |
| ↳ same track, 3rd pass | adversarial review findings 1,2,3,4,6,7,8 sent home | complete — `fdd035f`, each of 2/3/4/7 proved on a live local server | **Not approved on pass 2.** Secrets exposed to `pnpm install`; a green run printing ГОТОВО without knowing it; the wrong zip uploadable silently; `fetch` following a redirect while carrying `Authorization`; no request or job timeout; a foreign response body printed verbatim while the runtime access token is masked by nothing; README still describing manual upload as the only path |
| ↳ same track, 4th pass | root `package.json`'s lying scripts + `DW-57` | complete — `6f29af4` | Same file, one edit; fixing it is what makes this batch's own local verification mean anything |
| ↳ test author, 2nd pass | 21 of 36 acceptance tests broken by the new archive check | complete — 36 → **44**, all green | Their fixtures are the literal text `zip-bytes`; the implementer correctly refused to edit another author's tests |
| ↳ same track, 5th pass | the archive check misses the payment link and an in-code tunnel address | complete — `b9d82d4` | Money (§13.8, non-deferrable) — found by the test author, by running |
| ↳ same track, 6th pass | `newestZip` will pick the *sources* archive | complete — `30cf0a1`, plus `f9711b3` carrying the author's repair | Same defect the freshness review found in the sibling file, in the file where it uploads rather than prints |
| ↳ same track, 7th pass | second adversarial review, of the delta `19592ab..917c027` | complete — **delta holds**, 5 findings, none blocking | The track changed a great deal after its first review; §13.9 — nothing reaches Lev unreviewed |
| ↳ same track, 9th pass | review findings 1–4; **branch frozen afterwards** | in progress | Corrupt archive → Node stack; unbounded inflation (597 KB → 1299 MB); redaction misses a token arriving without "Bearer" (local runs only, CI covered by `::add-mask::`); worst-case wait 150 min against a 45-min job ceiling, so the do-not-re-run note never prints |

**The HTML gap is measured, not inferred.** The freshness track opened the real bundle and found
it carries **`auth.html` and `upgrade.html`** — two pages the old `.js`-only tunnel search never
opened. The widened search reads 12 text entries and correctly skips the 4 PNG icons. So this
was never "HTML is a plausible carrier"; HTML files are actually in there.

**Both remaining tracks were interrupted mid-pass by a session limit** (2026-08-04, ~19:30
Berlin), not by any failure of their own. Nothing was lost: `story/cws-upload-workflow` holds
uncommitted work on `cws-upload.mjs` (findings 1–2) plus the test author's uncommitted 57-test
file, and `fix/release-zip-freshness` holds uncommitted work on both its files. Both resumed
with the on-disk state written into the brief so neither has to rediscover it.

**An orchestrator error, recorded because it is mine and it nearly cost a review.** I kept
sending the upload track work while an adversarial review was running against it, so the branch
moved under the reviewer — it watched `cws-upload.mjs` change between its first and second
read, and had to re-issue its findings against `917c027` with an explicit warning that they
expire if the track keeps writing. The review still landed, but only because the reviewer
noticed and said so. **Rule for the rest of this batch: a branch under review takes no new
work.** Finding 5 of that review (`DW-57` still open) is an artefact of the same problem in the
other direction: it *is* retired, on the batch branch, which the reviewer's worktree cannot see.

**What the review established rather than assumed:** all three real store archives — including
the published `1.0.1` — pass inspection, so the expensive hypothesis (a false refusal on a
genuine release) is dead. `ГОТОВО` prints only on `UPLOAD_OK`; an unknown state word is treated
as still-pending and **never** as success, checked by feeding it `BANANA`. `redirect: 'error'`
and `AbortSignal` are both present on all three requests. Four things it explicitly dismissed
after checking: entry names containing `../` (nothing is ever extracted to disk), a catalogue
overstating its entry count, two `manifest.json` entries in one archive, and unrealistic
fixture names.
| ↳ test author, 3rd pass | 24 of 44 broken by the payment-link check | complete — **51/51** | Single cause: their archive helper builds a bundle with no JS at all |
| ↳ same track, 8th pass | the tunnel check has a gap: HTML | complete — `3f6e743`, `917c027` | Third tightening, same class as the money one — passes store review, breaks for users, no signal |

**A third tightening, and it lands on the feature the batch cannot afford to break.** Both
tunnel checks read only `host_permissions` and `.js`. Verified by running: an archive where
`trycloudflare.com` survives **only in an HTML file** is accepted and uploaded. HTML is not a
contrived carrier here — it is the *most likely* one: the review relay is an HTML page whose
address derives from the backend URL (`DELIVERY.md` §6.2), and a tunnel exists on this project
precisely for manual review testing, because youtube.com cannot frame localhost. The published
result is a review player pointing at a tunnel that died hours after that manual test: page
does not load, **no audio**, nothing reported — DD-27 and T-65, the one feature whose whole
point is listening. The same gap is in `build-release.mjs` (its tunnel search is JS-only), so
it is shared rather than introduced here; routed to `fix/release-zip-freshness`.

**The test author checked the *precision* of the new checks, not only their presence.** A
payment link present only in a `.js.map` or only in `.html` correctly does **not** count as
real, and it added tests locking that down — reasoning that if someone later loosened
`.endsWith('.js')` to `.includes('.js')`, a build with a lost payment link would ship while the
check still looked healthy. It also noticed the third behaviour shift (`30cf0a1`, archive
selection by name) **on its own**, from the journal rather than from being told, recognised it
as criterion 1 and therefore its own, and added three tests: a stray `random-backup.zip` no
longer wins on recency; a folder holding only that is honestly "no build"; a `-sources.zip`
does not beat a `-chrome.zip`.

**Two honest limits it recorded rather than papering over:** a payment link surviving only in a
comment or a dead branch of `.js` would pass while the behaviour is broken — true of any text
inspection, and it sees no way `wxt build` produces one, since minification strips comments;
and if WXT ever emits `.mjs` chunks, a legitimate release would be refused. Neither is a defect
today; both are written down so the next reader is not surprised.

**The sources-archive fix was tested against the selection, not against the accident.** The
fixture sources archive is a **fully valid, inspectable** zip that passes every content check,
so the test proves the filter chooses correctly rather than re-proving the lucky fact that a
real sources archive has no manifest and would fail inspection anyway. That distinction was
explicit in the instruction and the track honoured it.

**And it found the same disease in its own fixture.** Its earlier debug-build test used the
filename `…-1.0.2-chrome-debug.zip` — a name **no real build ever produces** — and had been
passing only because of it. Under the new `-chrome.zip` filter that fixture would have silently
stopped testing anything. Rewritten to the realistic collision: a release archive and a debug
archive at different versions, with the identical naming a real build gives them.

**The money fix was verified against real archives, not only its own.** The zip reader had until
then only met zips the track built itself, so it was pointed at genuine `wxt zip` output in the
main worktree — `1.0.0`, `1.0.1` and `1.1.0`, real deflate, 174–182 KB, including **the version
actually published to the store** — and parsed all three. Then the converse was *built* rather
than simulated: `pnpm --filter @say-again/extension zip` with no env, producing exactly the
mid-week debug archive from the scenario, under the same filename a release archive would have.
Refused. That zip was then deleted from the worktree so it would not sit there as a trap.

Both refusals send **nothing at all** — not even the token exchange — because the archive is
inspected before any credential is used.

**The test author refused the shortcut offered to it, and was right.** Told it could lift the
implementer's ~60-line zip helpers verbatim, it wrote its own instead: shared archive-building
code between the stand and the implementation would destroy independence **exactly where it now
matters most**, the archive parsing. It never opened the implementer's test file.

**It also went past accommodating the new behaviour and judged it, as asked.** Ten manifest
variants run directly against the check: it accepts the production origin, a *different*
genuine public domain, and the production origin with extra permissions; it rejects `.invalid`,
`trycloudflare.com`, `localhost`, `127.0.0.1`, `http://` instead of `https://`, an empty
`host_permissions`, and `<all_urls>` — every rejection with **zero** network requests, token
exchange included. Two of its new adversarial cases are the ones worth naming, because a coarse
"public address or a developer's machine?" test might plausibly have missed them: **CI's own
canary artifact** (`prod-backend-not-configured.invalid`) and **a manual-test tunnel build**
(`trycloudflare.com`) are both public https addresses, and both are refused. Its verdict on the
coarse question: keep it — an exact string match would put a second copy of the production URL
in the uploader, and on the day the domain changes the extension would silently stop uploading,
fixable only by a code change and a release. It found no legitimate release archive the check
would refuse.
| `fix/guard-git-test-env` | 2026-08-04, implementation | complete — `2db42a3`, one file | — |
| ↳ same track, 2nd pass | review findings 1, 3, 5, 6 sent home | complete — `99ea5e7`; 16 cases → 19 | **Not accepted on pass 1.** Finding 1 is a regression the diff introduced: every case moved to a quoted `cd` path, leaving the **bare** form — the only one covered before — covered by nothing. Also an `echo` case that passes for an unrelated reason, a fixture that litters temp on a prep failure, and a comment describing a shape the fixture does not build |
| `fix/release-zip-freshness` | 2026-08-04, implementation | complete — `b1f7f3e` | Cut under §13.9 from review finding 3 + 5b — `build-release.mjs` belongs to no track |
| ↳ same track, 2nd pass | the script's closing line, from the upload track's review | complete — `1f8c010` | `build-release.mjs:332` still told the reader to upload by hand — the batch's own subject |
| ↳ same track, 4th pass | the tunnel search is `.js`-only here too | in progress | Shared with the uploader; the review relay is HTML, so the likeliest carrier is the file neither check reads |
| ↳ same track, 3rd pass | adversarial review findings 1–6 sent home | complete — `3b09ec9`, 15 tests → 22, every mutant killed by name | **Not approved on pass 2.** The guard is deletable with all 15 tests still green; the good CI message is unreachable in CI; "newest zip" will one day pick the *sources* archive; the shared-package build step is unverified; two tests read source text instead of behaviour |

**Guard-git track, pass 2 — accepted.** All four findings closed, each with its own mutation:
`cd-bare`, `-C`-bare and `echo-skip` mutations each now fail exactly the case whose name
promises them, where before the fix all three cost **zero** cases. It took the more expensive
option on the detached-HEAD finding — built the real CI shape (root checkout detached, no `cd`
at all) rather than correcting the comment to match a weaker case. One argued deviation from
the reviewer's prescription, accepted: it did not add a `setup.cwd` knob, because the bare
cases are relative to the fixture's main worktree, which is already where the guard process
starts — an unused knob would be untested code living inside a test.

**Freshness track — accepted in substance.** The proof is the batch's strongest: with `.output`
backdated 18 hours and `pnpm` stubbed to match nothing, the **old** script exits `0` printing
ГОТОВО with both verifications "passing" on yesterday's bundle; the new one exits `1` and
explains *why* the build steps appeared to succeed. It also checked the false-positive
direction — a real build over that same stale `.output` still exits `0`. Defect 2 was confirmed
redundant from wxt's own source (`registerWxt` → `internalBuild` → zip, and `internalBuild`
wipes the output dir first), not from timings. 14 new tests; blinding the age comparison turns
4 of them red.

**Item 1 as built:** `scripts/cws-upload.mjs` with `run()` taking every external dependency as
a parameter and *returning* an exit code, so the whole scenario replays without network;
`.github/workflows/release-extension.yml`, `workflow_dispatch` only, checking credentials via
`--dry-run` **before** the build so a missing secret costs seconds rather than a full compile.
The no-publish scan was proved non-decorative by planting a file containing a publish URL and
watching the test go red naming it — that is the right way to establish a negative, and it
scans untracked-but-not-ignored files too, so a new file cannot slip past.

**One deliberate deviation from the fixed interface, accepted:** `test:scripts` is
`node --test "scripts/**/*.test.mjs"`, not the `node --test scripts/` I specified. My form
does not work — node treats a positional argument as a glob and tries to load the bare
directory as a test file. The script *name* the other track depends on is unchanged, so the
cross-track contract holds.

**A third track was cut, `fix/guard-git-test-env`.** `scripts/guard-git.test.mjs` assumes some
worktree is standing on `main` and fails when none is — which is the normal state for the
entire life of every batch, and also what CI sees on a `pull_request` (detached merge commit,
no local `main`). Harmless while nothing ran it; this batch is what runs it. Not deferrable:
a merge gate that is red by default is not a gate, which is DW-73's disease exactly.

**Item 2 as built:** `extension-build` now runs `pnpm release:extension` and uploads **no
artifact**. The track argued this over the alternative (keep the placeholder build, drop only
the artifact) on the grounds that the placeholder host `…-not-configured.invalid` is one
`build-release.mjs` **rejects** — so the old canary guarded a path a release can never take,
and proved only that a prod-mode build compiles. Accepted.

**Its findings, all handled here on the batch branch (§13.2 duty 3), commit `d2ead48`:**

- `DELIVERY.md` §4 item 3 and the §3 secret table both described the old job. Corrected. The
  track deliberately did **not** fix them itself, to avoid two branches editing one paragraph —
  right call.
- **`pnpm -r test` never reached `scripts/`**: `pnpm-workspace.yaml` lists only `packages/*`,
  so `guard-git.test.mjs` and `journal-local-ids.test.mjs` have existed without ever executing
  in CI. Not failing — *not running*, which is identical in a green log. The `test:scripts`
  step turns them on; this is the batch's most valuable accident.
- The committed-constants decision (§3) rested on "the store zip is not built in CI", which
  this batch makes false. Re-argued rather than left standing on an expired premise: it holds
  now because one definition site means the laptop build and the CI build cannot drift.

## Questions for Lev (§13.7)

Never a block. The option already taken is part of the entry.

| Question | Option taken |
|---|---|
| The upload path cannot be proved end to end by any agent: it needs a Chrome Web Store OAuth client, a refresh token and the item id, all of which only Lev can create. | Built and tested against a fake HTTP layer so the request shape, the failure messages and the "never publishes" guarantee are all machine-proved; the one-time setup is written up as a copy-pastable step in the checkpoint check-list, and the first real upload is a step Lev runs. |
| **The credential CI will hold can also publish.** Upload, publish and `fetchStatus` share the one scope `…/auth/chromewebstore`; the only narrower scope cannot upload. So a leaked refresh token could submit this extension for review — there is no way to issue a weaker one. | Proceeded, because no alternative exists and the alternative to proceeding is no automation at all. Mitigated the two ways available: the repository contains **no publish call at all**, asserted by a test rather than by inspection, and the token lives as a repository secret. Recorded in `DELIVERY.md` §6.6 so it is visible to whoever creates the token. Lev decides whether that trade is acceptable **before** he creates the credential — it is in the check-list as the first step, not a footnote. |
| The repository secrets `PROD_WXT_BACKEND_URL` and `PROD_WXT_STRIPE_PAYMENT_LINK` are now read by nothing — no workflow, no script, no config (verified by a repo-wide search, not assumed). | Left them in place and did not delete: removing credentials from a repository's settings is Lev's, not an agent's, and nothing breaks either way. Named in the check-list as an optional tidy-up. |
| When the upload succeeds but the follow-up status check fails (e.g. a 503), should the job go **red**? The package is safely in the draft; only the confirmation failed. | Kept the exit code at **1** (red) and fixed the message instead. Red then honestly means "I could not confirm the result", which is true. Returning 0 would make the colour match reality but risks a genuine status problem being waved through. The message now says the package is already in the draft and that re-running is unnecessary — without that sentence Lev presses the button again and earns a second red run, this time a real one ("this version already exists"). Overrule freely; it is one constant. |
| The new `scripts/cws-upload.mjs` writes its operator-facing output in **Russian**, matching its sibling `scripts/build-release.mjs`, which is against `CLAUDE.md`'s English-for-artifacts default. | Matched the sibling. The two scripts are the release pair and are read one after the other by the same person; a bilingual pair reads as an accident. Identifiers, filenames and commit messages stay English. Trivially reversible if Lev prefers the rule over the consistency. |

**Item 3 as built:** the test now **builds the repository state it needs** — a throwaway repo
with a `main` branch plus a real linked worktree via `git worktree add` — instead of reading
the ambient checkout. The alternative ("detect a worktree on `main`, skip the cases when there
is none") was rejected for the right reason: it would have silenced exactly the four cases the
guard exists for, and silenced them *in CI*, the one environment where a red run has to mean
something. That is DW-73's disease from the other side — green because nothing ran.
`guard-git.mjs` itself was not touched; the guard was right and the test was wrong.

**On "proved by mutation" — the claim as first written here was stronger than the truth, and
the review measured the difference.** What was proved is that blinding the guard's `onMain`
check turns four cases red in an environment reproducing CI. That is real and it is the part
this track was about. It is **not** the same as "the guard is under test": the reviewer ran 18
mutations against the 16 cases and **8 survived**. Two of those eight were regressions or
gaps this track could fix and did (the bare `cd`/`-C` form, and an `echo` case passing for an
unrelated reason); the remaining six are `DW-100`. Corrected here rather than left standing,
because the overstated version is what Lev would otherwise have read at the checkpoint.

Sixteen of sixteen cases now execute in all three environments; the old version would have run
4 red and 3 **silently skipped** in CI. Platform risk closed by experiment, not argument:
Debian and Alpine, git 2.39 and 2.54, root and non-root, no git identity, hostile global
config, `TMPDIR` containing a space and an apostrophe — 16/16 throughout, no temp litter.

**`DW-93` was this exact defect and nobody noticed it was being closed.** Retired on the batch
branch, with its resolution recording that the fix deliberately did **not** follow the approach
the entry prescribed — deriving the expectation from the ambient branch would have skipped the
strongest cases precisely in CI.

**A fourth track was cut, `fix/release-zip-freshness`** — from the review of item 2, for two
defects in `scripts/build-release.mjs`, which no track owns. Fixed rather than deferred
because this batch is what makes them reachable:

1. **A build that did nothing can report success.** `pnpm --filter <name>` exits 0 when the
   filter matches no project; the script checks that the bundle directory and a zip *exist*,
   never that they are *fresh*. So after a package rename all three build steps would succeed
   having built nothing, the verification would inspect yesterday's bundle, find a correct
   `host_permissions` and a correct payment link in it, and print ГОТОВО. On Lev's laptop
   `.output` is almost always non-empty, so this is reachable **today**; in CI it is masked
   only by the runner starting empty — a property of the job, not the script. §13.8 forbids
   deferring anything that leaves a user on a silently wrong path, and shipping a stale bundle
   to the store is exactly that. The track also adds the first tests `build-release.mjs` has
   ever had — the last gate before users had none.
2. **The extension is built twice per run** (155 s, then a further 57 s inside `wxt zip`,
   measured). Harmless once a release by hand; now paid on every push.

**Independent acceptance tests for item 1: 36 written from the criteria alone, 36 pass, no
behavioural defect found.** The author tried the things that catch careless work — a filename
that sorts high but is older, a newer non-zip beside the zip, a whitespace-only secret, token
/ upload / status failures each separately, in-progress that never resolves. Its one red test
turned out to be its own wrong expectation, and it rewrote the assertion to be stronger rather
than weaker. It established "nothing can publish" two independent ways, including a static
scan that first proves it can catch a planted sample — so a vacuous pass is impossible.

**Shared documents corrected on the batch branch (commit `73414a6`), from the item-2 review:**
`delivery-map.drawio` still *drew* "Lev downloads the zip and uploads it (manual)" into the
store — the very sentence the batch removed from the code comment and from §4. Text fixed and
picture not is the state §7 rule 3 forbids resting in, and a diagram is where a new reader
looks first. Also §9 still instructed a reader to download a CI artifact that no longer
exists, and `DEV_RULES.md` §10 listed the `ci` job's steps without `test:scripts`.

**The second pass went further than the finding asked, correctly.** The wasted-second-run note
became one exported constant shared by both post-upload branches, and the track noticed that
the *surrounding wording* fought it: once the package is accepted, a later failure is not a
refusal but our inability to learn the result, so the generic "the published version is
untouched" tail was wrong in that branch and is dropped there. It also pinned the `run()`
parameter names with a test, because the failure mode is silent — a renamed key falls back to
its default, and a test meaning to inject a fake `fetch` quietly reaches the real network.

**It also caught something the process would have lost:** the acceptance test file was sitting
**untracked** in the worktree and would have vanished at merge. Committed unmodified, in its
own commit, attributed to its author (`19592ab`).

**The closing instruction was not just rewritten — it was pinned.** The new text names both
paths into the draft and states the boundary **with its reason**, because "neither submits for
review" on its own reads as an unfinished feature and invites someone to "fix" it; the
one-draft mechanic is what makes it a decision. The track then asserted the wording in a test:
the file must name `release:upload`, `Run workflow` and `DELIVERY.md §6.6`, and must **not**
mention the dashboard upload. That last assertion is the one with teeth — it is what would
have caught this line going false in the first place. It also verified both commands exist by
reading the other track rather than trusting the brief, on the grounds that printing a
non-existent command to someone mid-release would be its own version of this bug.

**The fourth instance of this batch's recurring disease, and the worst-scoped one — found by
the freshness track, outside its fence, not yet routed.** Root `package.json`:
`"typecheck": "pnpm --filter '*' typecheck"` and the same shape for `test`. On Windows the
script runs through `cmd.exe`, which does **not** strip single quotes, so the filter is
literally `'*'`, matches nothing, prints "No projects matched the filters" and **exits 0**.
Verified: `pnpm typecheck` → exit 0 having checked nothing. On Linux CI the shell strips the
quotes and it works — so this is invisible in a green CI log and silently untrue on the only
machine Lev uses. Every "I ran typecheck locally" claim made on Windows for the life of this
repository has been worth nothing.

**Fixed (`6f29af4`), and it corrected the register on the way.** `DW-57` claimed the sibling
`build:extension` / `dev:*` scripts in that same file "resolve zero packages and do nothing".
Checked by running rather than reading: on pnpm 10.18.3 they work, because **pnpm matches a
package by its directory name as well as its `name` field**. So DW-57 described a bug that did
not exist — retired as *explicitness, not repair*, with that reason recorded so nobody hunts it
later. The genuine defect was the quoting, and it hides in a way worth remembering: typing
`pnpm --filter '*' typecheck` at a PowerShell prompt **works**; only the npm-script path, which
goes through `cmd.exe`, fails — and that is the only path anyone uses.

**The freshness track corrected the brief I sent it, and the correction changed the fix.** I
claimed a `startedAt` moved after the build would silently disarm the guard. It would not — a
later reference point still finds an 18-hour-old file stale. What it actually does is invert
the failure and is just as bad: files written *during* the build become older than the
reference, so **every honest build is refused for having taken time**. A stub that writes
nothing cannot tell those two apart at any arrangement of ages, so the stub gained a second
mode that writes real artifacts and spends longer than the clock slack doing it. That is the
smallest thing that pins *where* the clock is read, and it is what kills the coherent form of
the mutant — the one that moves the declaration and the checks together and reads as tidying.

**Its new test then caught a mistake in its own fix.** Judging the bundle by the *directory's*
timestamp is wrong: a directory's mtime tracks names appearing and disappearing, not writes, so
overwriting in place leaves it untouched. It passed only because wxt happens to `fs.rm` and
recreate — i.e. a release refusal would have depended on how a builder chooses to write files.
The directory is now asked only whether it exists; age is asked of the files the verification
actually reads. Kept closed as its own mutant.

**Accepted deviation:** `BACKEND_URL` and `STRIPE_PAYMENT_LINK` are now exported (values
unchanged) so the test fixture is built from the constants the script actually searches for
rather than a second copy of the same strings — this batch's central lesson applied to its own
test.

**The cross-track question is answered, by someone who read both files.** The freshness
reviewer read `cws-upload.mjs` on the sibling branch and confirms the two **agree**: same
`-chrome.zip` filter, same NUL-byte-in-first-8-KB text sniff, same widths (tunnel over all
text, payment link `.js`-only). The one asymmetry is deliberate and argued on both sides — the
builder compares the **exact** constant, the uploader checks only the **shape**, so the
production values keep a single home. Integration check 4 below is therefore already satisfied
in substance; confirm mechanically after the merge.

**Freshness track, second review — not approved, and the finding is the same shape as the
first, one level deeper.** Of the four places that ask an artifact's age, only the `shared` one
is covered: every scenario that ages anything also ages `shared`, so that check fires first and
the script never reaches the other three. Deleting the manifest, payment-file and zip checks —
individually **or all three together** — leaves 26/26 green. Driven end to end: with those
lines gone and the suite green, a real run exits **0**, prints ГОТОВО over yesterday's zip, and
prints its own line claiming everything was written by this run. The commit message's
"`requireFresh` calls deleted (2 red)" was literally true and substantively misleading — the
mutant removed all four and both reds came from `shared` alone, crediting one site's work to
four. That accounting error is exactly what made the *previous* suite look sufficient.

## Assembly — all four tracks merged 2026-08-04, no conflicts

| Track | Head merged |
|---|---|
| `fix/ci-canary-zip` | `a6a732c` |
| `fix/guard-git-test-env` | `99ea5e7` |
| `fix/release-zip-freshness` | `cc55fa6` |
| `story/cws-upload-workflow` | `98efae7` |

**Results on the assembled branch:**

- **`pnpm test:scripts` — 130 tests, 0 failures, and all five files provably executed.** Not
  taken from the arithmetic: confirmed by grepping for a signature test name from each file.
  This is integration check 1, and it is the one that mattered — these suites were decoration
  on every individual branch, and they are a gate now.
- `pnpm typecheck` clean across all three packages; `pnpm test` green (1195 extension, plus
  backend and shared). Both commands are themselves newly meaningful on Windows — before this
  batch they exited 0 having done nothing.
- `guard-git.test.mjs` passes here, from the main worktree standing on the **batch branch** —
  the exact state that used to fail it.
- e2e running.

## Final state, 2026-08-04 — ready for the checkpoint

Integration review: **the assembly holds, no harmful code.** Seven findings, six of them in
documents the batch branch itself wrote and nobody had read against the merged result; two of
those actively led a future reader to disarm a guard or build the forbidden thing. All closed —
three sent home to their tracks and re-merged, the documents fixed here.

| Suite | Result |
|---|---|
| `pnpm typecheck` | clean, three packages |
| `pnpm test` | green — 1195 extension + backend + shared |
| `pnpm test:scripts` | **130 / 130**, five files confirmed executed by name |
| e2e, built extension in Chromium | **245 / 245**, 13.7 min |

The e2e run predates the last few commits, and that is sound rather than overlooked:
`git diff --stat <e2e commit>..HEAD -- packages/` is **empty** — only scripts and documents
changed after it, so nothing the suite exercises has moved.

Two things the integration review established that no track could:

- **Both halves of the release agree on the same archive.** Run over one built pair: 16 files
  each side, the same 12 judged text, the payment link found in the same file, no tunnel on
  either side. The only difference is the declared one — the builder compares the exact
  constants, the uploader checks shape.
- **Nothing here can publish**, established a third way, independent of the two tests: a sweep
  of all 594 files (including `.md`) for six patterns covering *both* API spellings, plus the
  actual URL list from a live run through a real socket — exactly three addresses.

## Integration checks that must run on the batch branch (§13.2), not in a track

Each of these is invisible from inside any single track — which is exactly why they are listed
here rather than trusted to a reviewer who can only see one branch.

1. **`pnpm test:scripts` must actually execute `build-release.test.mjs`.** Its 15 tests are
   **decoration until two other branches land**: `story/cws-upload-workflow` supplies the
   `test:scripts` script and `fix/ci-canary-zip` supplies the `ci.yml` step. Named as a risk by
   the freshness reviewer: if the upload track's rework moved or renamed that script, these
   tests would silently stop existing for CI — and a test that is absent looks exactly like a
   test that passed. After the merge, run it and confirm the executed-file list names
   `build-release.test.mjs`, `cws-upload.test.mjs`, `cws-upload.acceptance.test.mjs`,
   `guard-git.test.mjs` and `journal-local-ids.test.mjs`.
2. **The full `scripts/` suite must be green**, which it cannot be on any track branch: every
   track has reported `guard-git.test.mjs` red against its own base, and that is fixed only on
   `fix/guard-git-test-env`.
3. **`ci.yml` and the release workflow must agree** — the canary and the release build both run
   `pnpm release:extension`, and only the batch branch has both files at once.
4. **`newestZip` exists in two files** (`build-release.mjs` and `cws-upload.mjs`) with the same
   sources-archive hole. Both fixes must be present, and they were written by different tracks.

## Known first-run risks (not defects — things that can only be settled by the first real press)

- **Whether the literal `me` is accepted as `{publisherId}` in the resource path.** Google's
  reference does not say. Mitigated by `CWS_PUBLISHER_ID`, so a rejection costs a repository
  variable rather than a code change and a release.
- **Whether `:upload` needs an `uploadType=media` query parameter.** The v2 media-upload page
  documents **no** query parameters at all, which is why the pinned URL carries none — checked
  again after the track raised it, not assumed. If Google in fact requires it, the upload
  fails **loudly**, with the store's own words, on a press Lev is watching, and the fix is one
  query parameter. Recorded here so that failure reads as a known open question rather than a
  mystery.

## Deferred (§13.8)

Nothing from the acceptance criteria may appear here.

| Item | Why it was deferred |
|---|---|
| **DW-100** — six `guard-git.mjs` rules covered by no case, including `;` as a segment separator, which is the **only** separator PowerShell has | Extending the guard's coverage is growth beyond the track's fence (§7 rule 1, §13.10), and the guard is no more broken today than it was yesterday. The expensive part — a fixture that makes these cases writable at all — is what this batch delivered, so the remainder is cheap whenever it is picked up. Full reasoning in the register. |
| Automatic version bump + changelog generated from commits since the last tag (`DELIVERY.md` §6.6) | Outside intake — Lev asked for build-and-upload only, and a batch does not grow (§13.10). Nobody is left on a broken path: the workflow refuses with a clear message when the version was already uploaded, so the failure mode is a named error rather than a silent no-op. |
