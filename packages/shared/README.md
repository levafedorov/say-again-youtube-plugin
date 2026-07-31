# @say-again/shared

**Updated:** 2026-07-31

What both the extension and the backend must agree on. Two kinds of thing live here:

- **Wire contracts** — Zod v4 schemas + inferred types for auth, cards, profile,
  translate, languages and error shapes (`src/*.ts`).
- **The scheduler** — `src/srs/`: SM-2 with Anki-style learning steps (DD-25), plus the
  `Scheduler` type and the `scheduler` binding every consumer imports. This is a real
  **algorithm**, not a schema, and it is shared on purpose: the extension and the backend
  must derive the same next-due date, interval and ease from the same rating, or a card
  rated in one place comes back at a different time in the other. Do not re-implement
  scheduling on either side — import it.

Consumed by both packages **as compiled `dist/`** — build it before typechecking or
building the others:

```bash
pnpm --filter @say-again/shared build
```

Scripts: `build` (tsc → `dist/`), `typecheck`, `test` (Vitest, colocated — `src/cards.test.ts`
and `src/srs/sm2.test.ts`; the script still passes `--passWithNoTests` so it stays green if
a file is ever removed).

Rules of thumb: what is here is the single shared definition — change it only together
with both consumers, and never import from `src/` across packages (always the built
entry point `@say-again/shared`).
