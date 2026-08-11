# Documentation Rules — SayAgain

**Updated:** 2026-08-10

Companion to `DEV_RULES.md` (which governs how work is planned, built and merged)
and `DELIVERY.md` (which governs how merged work reaches users). The entry point
and full document map live in `docs/README.md`.

---

## Folder Structure

```
docs/
  README.md           — documentation map: entry point, reading order, ID ownership
  brs.md              — business requirements specification, shared across all stages
  DEV_RULES.md        — development process rules
  DOC_RULES.md        — documentation rules (this file)
  DELIVERY.md         — delivery rules + runbook: CI, CD, dev/prod split, rollout
  delivery/           — diagrams and runbooks referenced by DELIVERY.md. A runbook is
                        written in the language of whoever executes it, not the repo's:
                        prod-manual-check.md is Russian because Lev runs it by hand. The same holds for the operator-facing scripts he runs by hand — `scripts/manual-test.mjs`, `scripts/build-release.mjs`, `scripts/cws-upload.mjs`: their comments and console output are Russian for the same reason, and that is sanctioned rather than an oversight.
  process/            — diagrams referenced by DEV_RULES.md: batch-process.drawio (§13)
                        and fast-fix-process.drawio (§13.11). Same relationship as
                        delivery/ has to DELIVERY.md — pictures of a rulebook, never a
                        second copy of the rules.
  store/              — Chrome Web Store listing: the copy (listing.md) and the assets
                        it is submitted with (icon source, screenshots, promo tiles, listing fonts). Stage-independent,
                        like the rulebooks: it describes the shipped product, not a stage.
  target/             — full product vision, all planned functionality (not yet built)
  prototype/          — completed stage (frozen)
  mvp/                — current active stage
  release/            — created when mvp is complete
  temp/               — future ideas, research notes, spike findings (short format)
```

The three all-caps files in `docs/` root are the **rulebooks** and are
stage-independent: `DEV_RULES` governs how work is made, `DOC_RULES` how it is
written down, `DELIVERY` how it reaches users. They are never frozen with a stage.

**One namespace is defined by a rulebook, and only one:** `DELIVERY.md` §7 owns **`P1`–`P6`**,
the prerequisite code changes the production rollout depended on — written without a hyphen,
which is the form every citation uses (`DELIVERY.md` itself,
`.github/workflows/deploy-backend.yml`, `packages/extension/wxt.config.ts`). It lives in a
rulebook rather than in a stage because those prerequisites are about how code reaches users,
not about what the MVP does. No other rulebook defines one.

Alongside `docs/` sits **`_bmad-output/`** — the execution record: `planning-artifacts/`
(epics.md, dated proposals/reports) and `implementation-artifacts/` (story files, retros,
the generated `sprint-status.yaml`, the `deferred-work.md` debt register, and the two
batch journals — `open-batches.md` on the trunk, `batch-journal.md` only ever on a batch
branch, both managed by `scripts/batches.mjs` and both holding **open work only**,
`DEV_RULES.md` §13.12), plus `decision-log.md` (narrative history). **`docs/` defines; `_bmad-output/` cites.** The
only ID namespace defined outside `docs/` is `DW-xx` (deferred work).

Also alongside `docs/` sits **`prod-reports/`** — screenshots of production defects, one
folder per shipped version, committed and pruned to the two most recent (its own `README.md`
has the rules; `DEV_RULES.md` §13.1 has the reason). It is **raw input, not documentation**:
nothing cites it, no ID is defined in it, and a report worth keeping past two versions stops
being a screenshot and becomes a `KI-xx` or a `DW-xx`. Root `/temp/` remains gitignored
local scratch and is a different thing entirely.

---

## Stage Roles

**`target/`** is the reference document for the full product. It describes the complete intended functionality across all stages. It is written before any stage begins and updated freely as the product vision evolves — not when a stage is completed.

**`prototype/`, `mvp/`, `release/`** are active build stages. Each stage contains a subset of the functionality described in `target/`. A new stage folder is created when the previous stage is complete.

Stage progression: `prototype/` → `mvp/` → `release/`

The relationship: `prototype/` ⊂ `mvp/` ⊂ `release/` ⊂ `target/`

---

## Documents Per Stage

**`target/`** — living product vision, not a stage:

- `urs.md` — user requirements specification
- `srs.md` — software requirements specification
- `dd.md` + `dd/` — *optional*: created when target-stage design work actually exists; a stub for symmetry's sake is not required

`target/` does NOT have `considerations.md` — risks and constraints belong in stage-specific folders (`mvp/`, `release/`) or in `temp/`.

**`prototype/`** uses a single lightweight document:

- `spec.md` — covers core features, hypotheses, definition of done, tech stack, and architecture sketch
- `STAGE_COMPLETE.md` — added when the stage is finished (see Rule 5)

**`mvp/` and `release/`** use a full document set:

- `urs.md` — user requirements specification
- `srs.md` — software requirements specification; also the register of FR-xx / NFR-xx / A-xx / AC-xx ids
- `dd.md` — design document (DD-xx decisions)
- `dd/` — artifacts: diagrams, mockups, schemas referenced by `dd.md`
- `ux.md` — *when the stage has designed UX*: UX-DR-xx requirements + the mockup map
- `considerations.md` — *optional*: deliberate trade-offs (T-xx), forward-looking only
- `known-issues.md` — *optional*: known defects (KI-xx) that shipped
- `STAGE_COMPLETE.md` — added when the stage is finished (see Rule 5)

`brs.md` lives in `docs/` root — it is not duplicated per stage.

---

## Rules

1. **`Updated:` field** — a document carries an `Updated:` date in its header, moved to the current date **in the same commit as the content change**. Never in a follow-up commit, never "I'll do the dates at the end": a date that lags is worse than no date, because it is believed.

   **Where the rule applies** — stated explicitly, because "every document, no exceptions" was read for months as "every file in `docs/`", while the entry points outside it — and all but one of the READMEs — quietly had no header at all:
   - everything under `docs/`;
   - `prod-reports/README.md`;
   - the registers under `_bmad-output/implementation-artifacts/` — `deferred-work.md` and `open-batches.md`;
   - the repo-root entry points — `README.md`, `project-context.md`, `CLAUDE.md`;
   - the maintained documents that sit next to the code — `packages/*/README.md`, `packages/extension/e2e/README.md`, `packages/extension/e2e/live/README.md`, `packages/extension/e2e/firefox/README.md`, `packages/extension/e2e/COVERAGE.md`, `supabase/templates/README.md`.

   **Where it does not, and why** — each of these already answers "how current is this?" some other way, so a header would be a second answer to maintain:
   - generated files (`sprint-status.yaml`) — regenerated, never edited (`DEV_RULES.md` §6);
   - story files, retros and dated proposals — append-only or dated in their own name;
   - `decision-log.md` — newest-first, every entry carrying its own date;
   - `batch-journal.md` — it carries `Opened:` instead; it lives for days and is then deleted (`DEV_RULES.md` §13.12);
   - a frozen stage's `STAGE_COMPLETE.md` — it carries `Completed:` and is dated exactly once, by rule 5; rules 5 and 6 then close the folder, so re-dating it would itself be the error. It is the only file inside the scope above with no `Updated:` header, and that is correct rather than an oversight;
   - the vendored BMAD install under `_bmad/` — installed, not authored (`DEV_RULES.md` §1.3). Our own overrides beside it, `_bmad/custom/*.toml`, **are** ours and are committed for exactly that reason (`DEV_RULES.md` §12.1) — but they are TOML configuration read by a workflow, not documents, so they carry no header either.

2. **`considerations.md` scope** — deliberate trade-offs relevant to the current stage, forward-looking (what we gave up, the target approach, when to revisit). It never carries descriptions of removed old behavior, bug reports (→ `known-issues.md`), or future-stage plans (→ `temp/`). And it is never a correction layer: a design doc the code contradicts is fixed in `dd.md` itself (DEV_RULES §7.2).

3. **`temp/` folder** — future ideas, next-stage plans, research notes and spike findings go here in short format. A note whose substance has been absorbed into a real doc gets a one-line `> Historical — absorbed into <where>` banner at the top (kept if cited from frozen docs or story files; deleted otherwise).

4. **No manual version numbers** — git is the version history. Documents do not carry version numbers.

5. **Stage completion** — when a stage is done, add `STAGE_COMPLETE.md` inside its folder with the completion date and a short summary of what was built. Do not edit completed stage folders after that.

6. **One active stage at a time** — only the current stage folder receives updates. Completed folders are frozen. `target/` is updated freely as the product vision evolves.

7. **Commit discipline** — each document update is a separate git commit with a clear, descriptive message.

8. **`target/` is not a stage** — it is never "completed" and never gets `STAGE_COMPLETE.md`. It is a living vision document that exists alongside all stages.

9. **Structure changes must be mirrored** — any change to the organization or structure of `docs/` must be reflected in both `docs/DOC_RULES.md` and `.claude/skills/doc-rules/SKILL.md` in the same operation. The skill file is a thin pointer to this file plus the trigger description — this file is the single source of truth for the rules themselves.

10. **URS and SRS must stay in sync** — `urs.md` and `srs.md` are updated together. Any user-facing change in `srs.md` must be reflected in `urs.md` (user needs and user stories), and vice versa. A change to one without checking the other is incomplete.

11. **One definition site per ID namespace** — every requirement/decision id (UN, CON, FR, NFR, A, AC, DD, UX-DR, T, KI, DW, P) is defined in exactly one file (see the table in `docs/README.md`); everything else cites it. Adding a namespace means adding it to that table.

12. **The two registers carry a fixed, machine-checked header per entry.** `deferred-work.md` (DW) and `considerations.md` (T) are the only documents in the project that grow without bound — one is a queue, the other a reference book — and both had gone stale in ways nobody could see. This rule is what makes the staleness visible; `node scripts/registers.mjs` is what enforces it (`DEV_RULES.md` §12: a rule no script checks is a wish).

    **Why a header rather than shorter entries.** The long prose in both files is a deliberate answer to a past failure — a short entry lost its context and nobody could rebuild it. Nothing here shortens an entry. The header makes the *summary* machine-readable so the detail can stay exactly as long as it needs to be, and be reached on demand instead of by reading the whole file.

    **DW — one metadata line, immediately after the entry's first line, indented two spaces:**

    ```
    - **DW-60 — One permanently-failing outbox op blocks card hydration forever, silently (MEDIUM — …).**
      — `MEDIUM` · trigger `when-touched` · area `sync` · found `2026-07-26` · checked `2026-07-26`
      <the body, unchanged>
    ```

    - `severity` — `HIGH` | `MEDIUM-HIGH` | `MEDIUM` | `LOW-MED` | `LOW`. Where the entry's own title also carries a severity word — the older convention — the two must agree; the guard compares them, which is why the title is not edited to remove it.
    - `trigger` — the **closed** list of conditions under which the item gets picked up, and the thing the open list is grouped by: `when-touched` (the code is next opened for any reason) · `before-event` (a named future event — a release, the first AMO submission) · `with-item` (together with another DW) · `if-observed` (only if it is ever actually seen) · `needs-lev` (blocked on a decision that is Lev's) · `none`. **`none` is a legal value and is never invented away.** An entry with no recorded trigger is a real defect in that entry, and the point of the value is that the guard can count them and the open list groups them where they cannot be missed.
    - `area` — the subsystem, from a closed list: `capture` · `navigation` · `sync` · `auth` · `billing` · `translate` · `analytics` · `backend` · `browser-build` · `ui` · `harness` · `process`.
    - `found` — when the entry was written. Taken from its provenance, which moves into the entry when the file is grouped by trigger instead of by source.
    - `checked` — **the date the entry's claims were last verified against the code, or `never`.** This is the field the whole rule exists for. An entry may assert for a year something the code stopped doing — `DW-48` asserted a money leak the code contradicted, `DW-113`'s own count was wrong by more than an order of magnitude — and a stale entry is worse than a missing one because it looks authoritative. `never` is the honest and expected value for most of the file; writing a date that no verification produced is the one thing this field must never do.

    **T — one status line, immediately under the `### T-nn` heading:**

    ```
    ### T-33 — Narrow cross-context `local:cards` write race accepted
    **Status:** in force · area `sync` · decided `2026-06-23`
    ```

    - `Status` — `in force` | `narrowed <date>` | `superseded by <id> <date>` | `reversed <date>`. A trade-off that has been **reversed or built** leaves the body of the file for the `## Resolved` list at the end, one line, keeping its id (see below). The intermediate states stay in place, because a narrowed trade-off is still in force in the part that was not narrowed — and that part is what a reader needs.
    - `area` — the same closed list as DW, and what the file is grouped by. A trade-off is a reference book entry: it is looked up by *subject*, never by urgency, and never by the date it was decided.
    - `decided` — the date it was accepted, which is what the chronological sections used to carry.

    **Both registers: an id retires, and never dangles.** A closed entry moves to `## Resolved` as one line carrying **the id it held**, so a citation written while it was open still lands on an answer. An id is never reused, and an id that was minted and abandoned gets a Resolved line saying so rather than becoming a silent hole. The guard fails on an id that is open and resolved at the same time — which is not hypothetical: seven DW entries were in both states at once for the whole of 2026-08-10, because a close-out wrote the Resolved lines and never removed the open entries.
