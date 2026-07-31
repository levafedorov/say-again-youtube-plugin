# Batch journal — batch/docs-review

**Opened:** 2026-07-31
**In it:** Ревью всей документации: убрать то, что перестало быть нужным, добавить недостающее, вернуть согласованность

Working state for THIS batch only, and only while it is open (`DEV_RULES.md` §13.12). It is
deleted at close-out — `node scripts/batches.mjs finish` — so nothing here survives into
`main`. Anything that deserves to outlive the batch is not journal material: a decision goes
to `decision-log.md`, a debt to `deferred-work.md`, a defect that shipped to
`known-issues.md`, a requirement to `docs/`.

Keep it current as work moves. This file is what survives a lost context — if it is stale, the
batch's state exists nowhere.

## Intake (§13.3)

Lev's message: «сделай ревью документации и почисти её от ненужного и добавь всё нужное.»
`prod-reports/` holds no version folders, so it contributes nothing. The extension is not
public, so there are no user complaints. **The whole queue therefore comes from one source,**
and its concrete contents come from a read-only audit of the corpus run before fan-out — the
audit does not add items, it fills in the one item Lev gave.

The corpus is 9 582 lines across ~60 markdown files in five disjoint groups, which is also
the track split (§13.6): each group is a set of files no other group touches.

## Items and acceptance

Acceptance is the same for every item, because Lev asked one question about five surfaces.
Per item, "done" means **all four** of these are observably true of that item's files:

- **A1 — nothing false.** No statement remains that the code, config, script or repo tree
  contradicts. Every doc claim about a command, a file path, a workflow step, an agent or an
  ID resolves against the real thing. Verified by re-reading the cited reality, not by
  assertion; each fix names the evidence.
- **A2 — nothing dead.** No section describing a world that has passed: shipped work still
  written as planned/pending, plans for branches that no longer exist, notes whose substance
  was absorbed elsewhere. `docs/temp/` notes end in exactly one of the three states rule 3
  allows (live / bannered / deleted), and a deleted file is proved uncited by grep first.
- **A3 — nothing missing.** A genuine hole a reader hits is filled. "Genuine" is the bar:
  something a reader needs and cannot get anywhere else, not a nice-to-have. An ADD that
  fails that bar is rejected in review, because padding the corpus is the opposite of the ask.
- **A4 — the rules hold.** DOC_RULES 1–11 pass for the touched files: `Updated:` matches the
  commit, one definition site per ID namespace, URS↔SRS in sync, `considerations.md` holds
  only forward-looking trade-offs, structure changes mirrored into
  `.claude/skills/doc-rules/SKILL.md`, English everywhere except CLAUDE.md.

**Public interface (§13.4).** Documentation has no signatures, so the interface each item
must respect is the corpus's shared contract, and it is binding on every track:

- the ID namespaces and their single definition sites, exactly as `docs/README.md` lists them;
- the folder structure as `docs/DOC_RULES.md` states it;
- the map tables in `docs/README.md` and `CLAUDE.md` — **owned by the batch branch, never
  edited inside a track** (§13.2 duty 3), so a track that renames or deletes a mapped file
  reports it instead of editing the map;

- every cross-file citation: a track may not break another track's inbound links, so a
  deletion is reported with its grep evidence rather than performed unilaterally when the
  citation lives outside the track's own surface.

**Where this batch reads §13.2 duty 3 narrowly, and why.** The rule reserves `dd.md`,
`srs.md`/`urs.md`, `ux.md` and the maps to the batch branch. Its stated reason is
concurrency: those files have one definition site, and two tracks editing them at once
produce contradictions plus a merge conflict that hides them. In a normal batch several code
tracks all invalidate the same spec files, so the hazard is real. In *this* batch those files
are not collateral — they are the deliverable of item 2, and only item 2 touches them. Moving
them to the batch branch would not remove a conflict (there is none to remove: the surfaces
are disjoint by construction) and would mean the orchestrator does a track's work with no
separate reviewer, which is a worse trade than the one the rule is preventing.
So: **`dd.md`/`srs.md`/`urs.md`/`ux.md` stay inside track 2**, and what genuinely is
cross-cutting — the map table and the ID-ownership table in `docs/README.md`, and the project
map table in `CLAUDE.md` — **stays on the batch branch**, since every track can change what
those tables point at. Track 1 owns the rest of `docs/README.md` but not those two tables.

| # | Item | Acceptance — the observable behaviour that decides it | Track |
|---|---|---|---|
| 1 | Rulebooks + entry points: `docs/README.md`, `DOC_RULES.md`, `DEV_RULES.md`, `DELIVERY.md`, `delivery/prod-manual-check.md`, root `README.md`, `project-context.md`, `CLAUDE.md` | A1–A4 on these files. Highest bar on A1: these are the most-read files, and a wrong rule here is copied into every later piece of work | `docs/rulebooks` |
| 2 | MVP spec set: `brs.md`, `mvp/urs.md`, `mvp/srs.md`, `mvp/dd.md`, `mvp/ux.md`, `mvp/considerations.md`, `mvp/known-issues.md`, `mvp/dd/MOCKUPS-MAP.md` | A1–A4, with A1 meaning specifically: no DD-xx that the shipped code contradicts, no citation to an ID that does not resolve | `docs/mvp-spec` |
| 3 | `docs/temp/` (15 notes), `docs/target/`, `docs/prototype/` (frozen — read-only), `docs/store/listing.md` | A2 is the main bar here. Each temp note ends live, bannered or deleted, with grep evidence for every deletion. `prototype/` is not edited at all | `docs/temp-target` |
| 4 | `_bmad-output/` execution record + `prod-reports/README.md` | A1–A2, with A1 meaning specifically: no `DW-xx` listed open that is provably shipped; `node scripts/sprint-index.mjs --check` green. Story files are not rewritten | `docs/bmad-record` |
| 5 | Docs next to the code: 3 package READMEs, `e2e/README.md`, `e2e/COVERAGE.md`, `e2e/live/README.md`, `supabase/templates/README.md`, `.claude/commands/`, `.claude/agents/`, the two skill files | A1–A4. A1 here means: every quoted command runs, and every `COVERAGE.md` row matches a real test | `docs/code-adjacent` |

**Not in this batch** (§13.10 — a batch does not grow): any change to code, tests or
configuration. If a document is wrong because the *code* is wrong, the document is not
"corrected" to match a bug — the finding is recorded and handed to Lev at the checkpoint as a
question or a `DW-xx`, and the doc keeps describing the intended design (§7.2 cuts the other
way only when the code is right and the doc is stale).

## Out and back

Who holds what, and what came back. A returned item names the track it went home to and why.

| Track | Sent out | Returned | Reason |
|---|---|---|---|
| `docs/rulebooks` | 2026-07-31 — 21 audited findings | returned ×3, fixed — **MERGED** (`ac86f6a`) | Review verdict RETURN. One blocker: rule 1's exemption list called `_bmad/` "vendored, not ours" while the same commit edited a file we authored there. Two majors: rule 1's new scope dropped the package READMEs the batch had already decided to include (and which track 5 had already stamped on that assumption), and the `P` namespace was written `P-xx`, a form that exists in zero places. Plus two stale section refs found by track 5, and ~10 lines failing A3. |
| `docs/mvp-spec` | 2026-07-31 — 15 audited findings | returned ×2, fixed — **MERGED** (`929c901`) | Review verdict RETURN on one sentence. NFR10 gained the claim that the banner and the footer "can never disagree"; they share one gate but the banner has two more, a 4-second settle timer and a dismiss, so on a captionless video the footer accuses it ~3.5s before the banner does, and a dismissed banner leaves the footer talking alone. Plus a provenance line pointing at the note track 3 deleted. |
| `docs/temp-target` | 2026-07-31 — 16 audited findings | passed; 4 returns absorbed — **MERGED** (`f823284`) | Review verdict PASS; three minors fixed and verified at source. Then a **second return from another track's review**: the MVP track disproved CON-03 against the code and fixed its own copy, but `target/srs.md` still says captions must be "available and enabled". The inheritance runs vision → MVP, so a reader following the corrected constraint upward lands on the superseded one. Neither track could see this alone. |
| `docs/bmad-record` | 2026-07-31 — 24 audited findings | returned ×2, fixed — **MERGED** (`b63906f`) | Review verdict RETURN. The new store-submission entry in the project's history says `1.0.0` was published unlisted and credits the release script to a day before it existed; three places including the track's own DW-66 edit say the published build is `1.0.1`, and the script landed 07-29. Plus the Story 4.3 note names the wrong half of the panel, and two additions from the rulebooks re-review: a genuine hole in DW-62's closure that nobody had recorded, and a stale description of what `batches.mjs check` does. |
| `docs/code-adjacent` | 2026-07-31 — 16 audited findings | returned ×4, fixed — **MERGED** (`06d55da`) | Review verdict RETURN. Its new ID-namespace check would report three false violations every run, because the ownership table names two sites for UN, AC and CON on purpose. A README gloss claims `config.ts` is "the only reader of `import.meta.env`" while the next bullet describes the counterexample. `batches.mjs check` was credited with inspecting the journal, which it never does. And the reviewer brief it rewrote tells an agent to diff against the batch branch without saying how to find it. |

**One track refused an instruction from this journal, and was right to.** The brief for
`docs/temp-target` said to add acceptance criteria to `docs/target/srs.md` "continuing from
AC-48". The track checked `docs/README.md` first, found that the `AC-xx` namespace is **shared**
between `mvp/srs.md` and `target/srs.md` exactly as `UN-xx` is, and that the MVP already defines
AC-49 through AC-96 — so continuing from 48 would have minted a target AC-50 colliding with an
MVP AC-50 about something else. That is rule 11 broken and every citation with it: the precise
failure the same brief warned it about for UN and that I failed to carry over to AC. It reused
the MVP's ids for shared criteria, written in the vision's words, and minted only AC-97 and
AC-98 for the two genuinely target-only ones. Recorded because an orchestrator instruction that
turns out wrong is worth more visible than a track that quietly worked around it.

**Both delta re-reviews found something the first pass could not**, which is the argument for
re-reviewing a fix rather than trusting it. The rulebooks track's new runbook step would have
had Lev report a false regression: it promises audio on the first review card after a 15-minute
idle, but the warm-up refuses to fire twice per page and the subtitle strip already claimed that
origin, so the card is legitimately silent. The code-adjacent track's *improvement* — replacing
a hardcoded namespace list with "iterate the ownership table" — turned three false alarms per
run into roughly ninety, because that list was a scope filter, not a duplication: it excluded
the two rows (`Story N.M`, `AC <story>.<n>`) that have no single definition site by
construction, and the sweep now reports all 54 story files as duplicate definitions.

**Audit before fan-out.** Every track's work list came from a read-only audit of its own surface,
run before the track branch existed and verified against the code, the workflows, the scripts and
git — not from reading the documents alone. 92 findings total. The audits also cleared large
parts of the corpus explicitly, which is worth as much as the findings: ID reference integrity
across the whole MVP spec set is clean (no dangling citations, no namespace defined twice),
`sprint-index --check` is green, all 36 e2e spec files are correctly mapped in `COVERAGE.md`,
the store listing's permission table matches the real manifest exactly, and `docs/prototype/`
is correctly frozen and correctly cited.

**Batch-branch work, held until the tracks land.** Three edits belong to the shared surface and
are mine (§13.2 duty 3). They wait until the tracks have merged in, so the same file is never
edited on two branches at once:
1. `docs/README.md` ID-ownership table — add the `P-xx` row (`DELIVERY.md` §7's rollout
   prerequisites are a real namespace, cited from two code comments, and the table does not
   list it).
2. `docs/README.md` map table — the `delivery/` row calls it "diagrams" when it also holds the
   256-line prod runbook, so the one document that says where things live cannot lead a reader
   to the prod check-list.
3. `docs/README.md` ID-ownership table — the `AC-xx` vs `AC <story>.<n>` rows need a notation
   rule. Story files write `(AC 4)`, the debt register writes `AC-4`, and `srs.md` defines a
   real unrelated `AC-04`: two different requirements distinguished by a hyphen. DW-18 records
   the collision and its own title is written in the ambiguous form.

## Integration review (§13.9) — RETURN, 2026-07-31

Ran on the assembled branch after all five tracks merged. It found what no per-track
review could: **two statements that were true when written and were made false by a track
landing afterwards.** The doc-checker skill justified its "do not compare ids across stages"
instruction with "`target/srs.md` stops at AC-48" — true on `main`, false the moment
`docs/temp-target` merged and took it to AC-99. And `target/srs.md`'s own intro says only
AC-97 and AC-98 are target-only, which that track's *own later commit* falsified by adding
AC-99. Neither author could have seen it; both files were correct on their own branch.

A third is the same shape one level down: `epics.md`'s requirements inventory had three
parallel range claims, one was repaired this batch and its two neighbours were left stale,
in a file that already cites the ids its own inventory says do not exist.

The rest are pointers that went stale in the same way — `DELIVERY.md` §5.4 and T-65 both
send a reader to "DW-62, resolved", and DW-74 recording the uncovered half landed after
both — plus two holes in rule 1's own scope, and one rule collision in `DEV_RULES.md` §7
that a track had to resolve by itself without the rule saying which row wins.

All eight routed to their home tracks (§13.9), none patched here.

**What it cleared, having actually checked rather than assumed:** all 45 files in rule 1's
scope carry `Updated:` (one exception, now being exempted), every file this batch touched
carries today's date, the four deletions are uncited across the *merged* tree, no id in the
whole corpus is defined twice, the ID-ownership table matches reality row by row, and the
rewritten namespace check reports **zero** violations against the assembled corpus — it
walked all twelve namespaces, the three multi-site rows and the `P1` homonyms.

**Final state, verified on the assembled branch 2026-07-31.** 51 files, +1313/-832, 52 commits.
`sprint-index --check` up to date; `batches check` ok. Rule 1 enumerated mechanically across
its whole declared scope: **45 files, exactly one without an `Updated:` header** — the frozen
`docs/prototype/STAGE_COMPLETE.md`, which the same batch explicitly exempted because rule 5
dates it and rule 6 closes the folder. 33 files carry today's date; the 11 older ones are
files this batch did not touch. Check 5 carries no numbers, ceilings or counts at all —
grep for `AC-[0-9]`, `stops at`, `eleven|twelve|thirteen`, `54` returns nothing.

## Questions for Lev (§13.7)

Never a block. The option already taken is part of the entry.

| Question | Option taken |
|---|---|
| **The Chrome Web Store listing is being corrected, and the final copy is Lev's.** Three claims in the public description are wrong, one of them reproducible by a reviewer: step 2 of "How it works" says "Click any line" to get a translation, but clicking a strip line seeks the video — capture is a drag-selection. The strip and per-word karaoke are also promised on "any" video when both have documented holes (no strip on non-json3 tracks; per-word timing only on auto-generated captions). And the data-disclosure section justifies its answers with "this build ships with billing disabled", which `1.0.1` did not. | Corrected all three to what is true, keeping the sell. The wording is quoted in full at the checkpoint so Lev can rewrite it without opening the file — the answers to the store's data questions did not change, only the reasons a reviewer checks them against. |
| **`known-issues.md` is empty while four user-visible defects are live in the published `1.0.1`** (DW-49 sign-out race leaking one account's cards into another; DW-50 non-atomic card limit; DW-51 a card saved during hydration vanishing for up to a minute; DW-52 no in-flight latch on translation retry, double-calling the paid vendor). `DEV_RULES.md` §7 says a bug that *ships* becomes a `KI-xx`. Two registers or one? | Took: leave `known-issues.md` without duplicating the rows, and add one line naming those four DW ids as what is currently broken in `1.0.1`. Reason: two registers describing one bug is exactly what the project's one-definition-site principle forbids, and a KI that only points at a DW adds a hop without adding a fact. |
| **Rule 1 (`Updated:` on every document) is violated four times or its scope was never stated.** Root `README.md`, `project-context.md`, `CLAUDE.md`, `deferred-work.md`, `decision-log.md`, `epics.md` and four package READMEs have no date; everything in `docs/` does. The two stalest documents found in this whole review are exactly the two with no date to make staleness visible. | Took: state the scope explicitly in the rule (all of `docs/`, the registers in `_bmad-output/`, `prod-reports/README.md`, the repo-root entry points and the package READMEs) **and** add the missing headers in the same pass, rather than narrowing the rule to `docs/` only. The other way leaves the files that most need a freshness signal without one. |
| **`docs/target/` has stopped being a superset of the MVP.** It defines user needs up to UN-25 while the MVP defines UN-50…UN-64; fifteen shipped features — including the rolling subtitle strip the store listing leads with — exist in no vision document. Filling that in means writing product ambition, which is Lev's territory, not a technical decision. | Took: add the fifteen needs and matching requirements, **keeping the MVP's own UN numbers** (the namespace is shared; renumbering would break every citation), and where the vision should want more than the MVP shipped, write the ambition in the vision's own words. Flagged for Lev to read as product direction rather than as a correction. |
| **DW-47 (Stripe webhook hardening) can only be answered by Lev.** The rollout's step 11 is verified with a real charge, which implies the endpoint is configured — but whether it subscribes to *only* the four needed event types, and whether the optional IP filter was applied, is dashboard state no agent can read. | Left open with the reason recorded, rather than guessed either way. Lev opens the Stripe endpoint page and says which event types are subscribed; if it is the four, the entry moves to Resolved with the rest of the Stripe work. |
| **DW-48 says a settings-panel toggle re-issues a paid translate call; the code no longer supports that.** The only automatic translate call is inside a watcher with an explicit single source, which a panel toggle cannot re-run. Confirming it costs Lev 30 seconds and needs a running browser. | Took: turned the entry into a confirmation step rather than leaving it asserting a cost leak the code contradicts — capture a phrase, open and close the settings window five times with the network panel filtered to `/translate`, expect one request rather than six. It is in the manual check-list. |
| **A viewer who never captures anything still wakes our backend once per captioned video.** The subtitle strip going active fires a throwaway request to warm the translation backend, so the first capture is fast instead of waiting out a cold start (measured: 3409 ms cold vs 85 ms warm). Someone who installs the extension and only ever watches pays that request every video and never uses what it bought. It is deliberate and `lib/warm-backend.ts` argues it at length — there is no cheaper signal that a capture is coming, and warming on every watch-page load costs strictly more. | Documented as an **accepted cost** in T-65, not as a bug — the code is doing the thing it says it is doing, and the doc's job is to record the trade rather than to hide it. If Lev would rather not spend requests on non-capturing viewers, the honest fix is a paid always-warm instance (`DELIVERY.md` §5.4), not a cleverer trigger; a different trigger just moves the cost. |
| The project's own specialist agents in `.claude/agents/` (`doc-keeper`, `story-dev`, `test-author`, `story-reviewer`, `architect`, `e2e-author`) were **not registered as usable subagent types** — spawning `doc-keeper` failed with "agent type not found". **Cause found and fixed in track 5: all six files carried only a `description:` key and no `name:`, without which nothing registers.** The failure is completely silent — the file exists, reads correctly, and simply never appears — which is how it survived from 2026-07-23 to now. | Ran this whole batch on the generic agent with each role's brief inlined verbatim, so the roles were honoured in content even though the harness did not enforce them. **The fix cannot be proved from inside this session**: the list of spawnable agents is built when a session starts, so it still shows the old set no matter what is on disk. Verifying it is one line in Lev's manual check-list — restart, ask for `doc-keeper` by name. Until that passes, §13.6's three-agent separation is a convention the orchestrator upholds by hand, not a guarantee. |

## Deferred (§13.8)

Nothing from the acceptance criteria may appear here.

| Item | Why it was deferred |
|---|---|
| **21 branches already merged into `main` still exist**, including `docs/cicd-plan` and several `story/*` and pre-reconstruction `review/*` and `worktree-*` names. `DEV_RULES.md` §3 says a merged branch that still exists is an error, not history — so the rule is currently on paper only. | Not documentation. Deleting branches is repo state, and §13.10 forbids growing the batch with discovery. It is a `chore/` sweep of its own; recorded here so it is not lost. Nothing in this batch depends on it — the doc fix that mentions `docs/cicd-plan` stands on its own. |
| **`.claude/agents/*.md` missing `name:` is being fixed, but nothing will stop it recurring.** The failure is completely silent: the file exists, looks right, and simply never registers. It survived since 2026-07-23 for exactly that reason. | The guard itself — a check in `scripts/` or a §12.1 row that fails when a file in `.claude/agents/` has no `name:` — is code, not documentation, and belongs to whatever batch does the branch sweep. The fix that makes the six agents work again **is** in this batch; only the mechanical guard against a repeat is deferred. |
| **`deferred-work.md`'s ~67 open entries have drifting line-number citations.** Five verifiably wrong ones are being fixed because they are being touched anyway; the rest are not being swept. | A full sweep of 67 entries is a batch of its own and would swamp this one (§13.10: a batch does not grow). The convention that ends the problem — cite a symbol name rather than a line number where the file is volatile — is being adopted for every entry this batch touches, so the register improves as it is worked rather than in one pass nobody reviews. |
| **`.github/workflows/ci.yml:76` carries a comment that would cause a wrong release.** It calls the store zip that CI produces "the exact artifact Lev uploads to the Chrome Web Store". `DELIVERY.md` §4 corrected that on 2026-07-29: the real store zip is built locally by `pnpm release:extension`, and the CI job is only a canary built from **placeholder secrets**. A future reader who follows the comment uploads a bundle with no live payment link. | The comment is inside a workflow file — code, not documentation, and outside every track's surface. Recorded rather than fixed, because the one-line change is not worth breaking §13.10's rule that a batch does not grow. It is a one-line `/fast-fix` the moment Lev wants it, and the *document* that matters (`DELIVERY.md` §4) is already right. |
| **The doc-checker's structure check will report `docs/prototype/` as broken on every run, forever.** The folder is marked `Completed: 2026-06-07` and was modified on 06-09 and 06-11, so the "do not edit a completed stage" check fires and always will. Historical, seven weeks older than this batch. | Recorded as a question rather than decided — it is a call about a frozen stage. **But the two options are not equal, and the rulebooks track argued the difference well enough to pass on:** correcting `Completed:` to the true last-touch date (2026-06-11) means editing a frozen file, which rule 6 forbids and which sets the precedent of editing a frozen folder "just this once". Exempting `docs/prototype/` from the modified-after-completion check keeps the freeze intact and costs one line in the checker. The exemption is cheaper **and** it is the one that does not weaken a rule in order to silence a warning. |
| **`packages/extension/src/entrypoints/content/App.vue:1120-1122` describes a mechanism that does not exist.** The comment says the main-world sniffer "dedupes per videoId so it never re-enables frame-by-frame and respects a user who later turns CC off". The sniffer says the opposite of itself at `timedtext-sniffer.content.ts:355-361`: the persistent once-per-video set was **deliberately removed**, because it made a cached re-visit skip the toggle so no timedtext fetch fired and the strip stayed empty. What survives is a per-mount in-flight guard plus a buffer self-gate. The described behaviour does happen, for a different reason. | A code comment, in a file outside every track's surface, describing behaviour that is currently correct by accident of a different mechanism. Nothing is broken today — but the next person reasoning about caption state from that comment will reason from a guarantee that is not there. Recorded rather than fixed: §13.10 says a batch does not grow, and this is a `/fast-fix` the moment Lev wants it. |
| **The heaviest open debt is untouched: DW-49, DW-50, DW-52.** A sign-out during an in-flight sync can resurrect one account's cards and later upload them into a different account; the server-side 100-card limit is not atomic; the translation retry pass has no in-flight latch and double-calls the paid vendor. | All three are code, and Lev commissioned a documentation review. They are **not** silently deferred: this batch makes them *visible* for the first time by naming them in `known-issues.md` as what is broken in the published `1.0.1`, which is the honest documentation answer. Fixing them is the obvious next batch, and DW-49 should lead it. |
