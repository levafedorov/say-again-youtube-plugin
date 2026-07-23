# @say-again/shared

Cross-package contracts: Zod v4 schemas + inferred types for auth, cards, profile,
translate, languages and error shapes. Consumed by both the extension and the backend
**as compiled `dist/`** — build it before typechecking or building the others:

```bash
pnpm --filter @say-again/shared build
```

Scripts: `build` (tsc → `dist/`), `typecheck`, `test` (Vitest; currently no test files —
runs with `--passWithNoTests`).

Rules of thumb: schemas here are the single wire contract — change them only together
with both consumers, and never import from `src/` across packages (always the built
entry point `@say-again/shared`).
