# Documentation Rules — SayAgain

**Updated:** 2026-06-13

---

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
- `dd.md` — design document
- `dd/` — artifacts: diagrams, schemas, and other design artifacts referenced by `dd.md`

`target/` does NOT have `considerations.md` — risks and constraints belong in stage-specific folders (`mvp/`, `release/`) or in `temp/`.

**`prototype/`** uses a single lightweight document:

- `spec.md` — covers core features, hypotheses, definition of done, tech stack, and architecture sketch
- `STAGE_COMPLETE.md` — added when the stage is finished (see Rule 5)

**`mvp/` and `release/`** use a full document set:

- `urs.md` — user requirements specification
- `srs.md` — software requirements specification
- `dd.md` — design document
- `dd/` — artifacts: diagrams, schemas, and other design artifacts referenced by `dd.md`
- `considerations.md` — *optional*: risks and constraints specific to this stage; add it only when the stage has risks worth recording
- `STAGE_COMPLETE.md` — added when the stage is finished (see Rule 5)

`brs.md` lives in `docs/` root — it is not duplicated per stage.

---

## Rules

1. **`Updated:` field** — every document has an `Updated:` date in its header. Update it in the same commit as the content change, always, no exceptions.

2. **`considerations.md` scope** — contains only the risks and constraints relevant to the current stage. Nothing about future stages.

3. **`temp/` folder** — all future ideas, next-stage plans, and early-stage notes go here in short format. Not in `considerations.md`.

4. **No manual version numbers** — git is the version history. Documents do not carry version numbers.

5. **Stage completion** — when a stage is done, add `STAGE_COMPLETE.md` inside its folder with the completion date and a short summary of what was built. Do not edit completed stage folders after that.

6. **One active stage at a time** — only the current stage folder receives updates. Completed folders are frozen. `target/` is updated freely as the product vision evolves.

7. **Commit discipline** — each document update is a separate git commit with a clear, descriptive message.

8. **`target/` is not a stage** — it is never "completed" and never gets `STAGE_COMPLETE.md`. It is a living vision document that exists alongside all stages.

9. **Structure changes must be mirrored** — any change to the organization or structure of `docs/` must be reflected in both `docs/DOC_RULES.md` and `.claude/skills/doc-rules/SKILL.md` in the same operation. Neither file is the single source of truth — both must stay in sync.

10. **URS and SRS must stay in sync** — `urs.md` and `srs.md` are updated together. Any user-facing change in `srs.md` must be reflected in `urs.md` (user needs and user stories), and vice versa. A change to one without checking the other is incomplete.
