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
| `fix/ci-canary-zip` | 2026-08-04, implementation | 2026-08-04, complete — commit `53856dc`, one file | — (in review) |
| `story/cws-upload-workflow` | 2026-08-04, implementation | — | — |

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
| The new `scripts/cws-upload.mjs` writes its operator-facing output in **Russian**, matching its sibling `scripts/build-release.mjs`, which is against `CLAUDE.md`'s English-for-artifacts default. | Matched the sibling. The two scripts are the release pair and are read one after the other by the same person; a bilingual pair reads as an accident. Identifiers, filenames and commit messages stay English. Trivially reversible if Lev prefers the rule over the consistency. |

## Deferred (§13.8)

Nothing from the acceptance criteria may appear here.

| Item | Why it was deferred |
|---|---|
| Automatic version bump + changelog generated from commits since the last tag (`DELIVERY.md` §6.6) | Outside intake — Lev asked for build-and-upload only, and a batch does not grow (§13.10). Nobody is left on a broken path: the workflow refuses with a clear message when the version was already uploaded, so the failure mode is a named error rather than a silent no-op. |
