# Deferred Work

## Deferred from: code review of story-1.1 (2026-06-17)

- **Backend `serve()` has no `error` handler** — `packages/backend/src/index.ts:8`. A port conflict (`EADDRINUSE`) raises an uncaught exception and exits the process ungracefully. Acceptable for the Story 1.1 skeleton; before the backend is run in any shared/CI environment, add a `.on('error', ...)` handler and make the port configurable via env.
- **`@say-again/shared` `main`/`exports` point at raw `.ts`** — `packages/shared/package.json:4-7`. Backend `tsc` build (`"build": "tsc"`) does not transpile workspace deps; it emits a bare `import ... from '@say-again/shared'` that, under Node ESM, resolves to `./src/index.ts` — a `.ts` file Node cannot execute. Dormant today because shared exports only types (fully erased) and the backend does not yet import it. Will break the production build the moment shared exports a runtime value (e.g. a zod schema) consumed by the backend. Fix before that: give `@say-again/shared` a real `tsc` build to `dist/` and point `main`/`exports` at `./dist/index.js` (with a `types` condition), or consume shared via a bundler/`tsx`-only path. `dev` (`tsx watch`) tolerates the `.ts` main, so the mismatch only surfaces in the `tsc` build.

## Deferred from: capture-timing change (sprint-change-proposal-2026-06-19)

- **Firefox `world:MAIN` minimum version** — the capture-timing fix relies on a `world:MAIN` content script (`timedtext-sniffer.content.ts`), which Firefox supports only from **v128**. The extension manifest currently declares `strict_min_version: 109`. Before any Firefox release, either raise `strict_min_version` to 128 or provide a Firefox-compatible capture path; on Chrome this is a non-issue. Tracked as a follow-up to the capture-timing correct-course, not part of that proposal's scope.

## Deferred from: code review of 1-7-card-limit-enforcement-and-remaining-count-display (2026-06-21)

- **`hydrate()` full-replace can drop a just-saved card on a concurrent `/watch` SPA remount** — `packages/extension/src/stores/phrases.ts` (`hydrate()`), `packages/extension/src/entrypoints/content/App.vue` (`onMounted`). `hydrate()` does `cards.value = await repo.getAll()` (replace, not merge), and the Vue app re-mounts per `/watch` navigation. If a `save()` write is still in flight when a new mount's `getAll()` resolves with the pre-write snapshot, the just-saved card is dropped from memory and the counter / `atLimit` momentarily regress. Pre-existing from Stories 1.1/1.4 (per-video remount + full-replace hydrate); not introduced by the 1.7 limit change. Revisit when the merge/sync engine lands (Epic 3) — that path needs a real reconcile rather than a blind replace anyway.
