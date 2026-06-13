---
description: Load documentation rules for the SayAgain project. Use automatically when creating, editing, or restructuring any file in docs/.
---

When working with documentation in this project, apply the following rules from DOC_RULES.md:

## Folder Structure

```
docs/
  brs.md              — business requirements specification, shared across all stages
  DOC_RULES.md        — documentation rules
  target/             — full product vision, all planned functionality (not yet built)
  prototype/          — current active stage, subset of target/
  mvp/                — created when prototype is complete
  release/            — created when mvp is complete
  temp/               — future ideas and next-stage plans (short format)
```

Stage progression: `prototype/` → `mvp/` → `release/`
Relationship: `prototype/` ⊂ `mvp/` ⊂ `release/` ⊂ `target/`

## Documents Per Stage

**`target/`** — living vision, not a stage:
- `urs.md`, `srs.md`, `dd.md`, `dd/` (diagrams and schemas)
- No `considerations.md` — risks belong in stage folders or `temp/`

**`prototype/`** — single file only:
- `spec.md` — core features, hypotheses, definition of done, tech stack, architecture sketch
- `STAGE_COMPLETE.md` — added on completion

**`mvp/` and `release/`** — full set:
- `urs.md`, `srs.md`
- `dd.md`, `dd/` (diagrams and schemas)
- `considerations.md` — *optional*: add only when the stage has risks worth recording
- `STAGE_COMPLETE.md` — added on completion

`brs.md` lives in `docs/` root — not duplicated per stage.

## Rules

1. **`Updated:` field** — every document has an `Updated:` date in its header. Update it in the same commit as the content change, always, no exceptions.

2. **`considerations.md` scope** — contains only the risks and constraints relevant to the current stage. Nothing about future stages.

3. **`temp/` folder** — all future ideas, next-stage plans, and early-stage notes go here in short format. Not in `considerations.md`.

4. **No manual version numbers** — git is the version history. Documents do not carry version numbers.

5. **Stage completion** — when a stage is done, add `STAGE_COMPLETE.md` inside its folder with the completion date and a short summary of what was built. Do not edit completed stage folders after that.

6. **One active stage at a time** — only the current stage folder receives updates. Completed folders are frozen. `target/` is updated freely as the product vision evolves.

7. **Commit discipline** — each document update is a separate git commit with a clear, descriptive message.

8. **`target/` is not a stage** — it is never "completed" and never gets `STAGE_COMPLETE.md`. It is a living vision document that exists alongside all stages.

9. **Structure changes must be mirrored** — any change to the organization or structure of `docs/` must be reflected in both this skill (`doc-rules/SKILL.md`) and in `docs/DOC_RULES.md` in the same operation. Neither file is the single source of truth — both must stay in sync.

10. **URS and SRS must stay in sync** — `urs.md` and `srs.md` are updated together. Any user-facing change in `srs.md` must be reflected in `urs.md` (user needs and user stories), and vice versa. A change to one without checking the other is incomplete.
