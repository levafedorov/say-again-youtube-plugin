# Deferred Work

## Deferred from: code review of story-1.1 (2026-06-17)

- **Backend `serve()` has no `error` handler** — `packages/backend/src/index.ts:8`. A port conflict (`EADDRINUSE`) raises an uncaught exception and exits the process ungracefully. Acceptable for the Story 1.1 skeleton; before the backend is run in any shared/CI environment, add a `.on('error', ...)` handler and make the port configurable via env.
- **`@say-again/shared` `main`/`exports` point at raw `.ts`** — `packages/shared/package.json:4-7`. Backend `tsc` build (`"build": "tsc"`) does not transpile workspace deps; it emits a bare `import ... from '@say-again/shared'` that, under Node ESM, resolves to `./src/index.ts` — a `.ts` file Node cannot execute. Dormant today because shared exports only types (fully erased) and the backend does not yet import it. Will break the production build the moment shared exports a runtime value (e.g. a zod schema) consumed by the backend. Fix before that: give `@say-again/shared` a real `tsc` build to `dist/` and point `main`/`exports` at `./dist/index.js` (with a `types` condition), or consume shared via a bundler/`tsx`-only path. `dev` (`tsx watch`) tolerates the `.ts` main, so the mismatch only surfaces in the `tsc` build.

## Deferred from: capture-timing change (sprint-change-proposal-2026-06-19)

- **Firefox `world:MAIN` minimum version** — the capture-timing fix relies on a `world:MAIN` content script (`timedtext-sniffer.content.ts`), which Firefox supports only from **v128**. The extension manifest currently declares `strict_min_version: 109`. Before any Firefox release, either raise `strict_min_version` to 128 or provide a Firefox-compatible capture path; on Chrome this is a non-issue. Tracked as a follow-up to the capture-timing correct-course, not part of that proposal's scope.

## Deferred from: code review of 1-7-card-limit-enforcement-and-remaining-count-display (2026-06-21)

- ~~**`hydrate()` full-replace can drop a just-saved card on a concurrent `/watch` SPA remount**~~ — **RESOLVED 2026-06-21 (retrospective follow-up, T-29).** Fixed at the storage boundary: `cards-repository.ts` now serializes writes through a promise-queue and `getAll()` awaits it, so a fresh `hydrate()` reads the disk only after any in-flight `add`/`remove` lands — the just-saved card can no longer be dropped (covered by `cards-repository.test.ts`). The deeper architectural change (hoist a single long-lived store so `hydrate()` runs once per page session instead of per navigation) remains deferred to Epic 3's sync engine — see considerations T-29.
