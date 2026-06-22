# Deferred Work

## Deferred from: code review of story-1.1 (2026-06-17)

- ~~**Backend `serve()` has no `error` handler**~~ — **RESOLVED 2026-06-21 in Story 2.1.** `packages/backend/src/index.ts` now makes the port env-configurable (`PORT`, default 3000) and attaches `serve(...).on('error', …)`, so an `EADDRINUSE` (or any listen error) logs a clear message and `process.exit(1)`s instead of throwing uncaught. Startup also fail-fasts on missing required env vars via `config/env.ts` (`loadEnv`, unit-tested).
- ~~**`@say-again/shared` `main`/`exports` point at raw `.ts`**~~ — **RESOLVED 2026-06-21 in Story 2.1.** `@say-again/shared` now has a real `tsc` build to `dist/` (`declaration: true`) and its `package.json` sets `"type": "module"`, `"main": "./dist/index.js"`, `"types": "./dist/index.d.ts"`, and an `exports` map with a `types` condition pointing at `dist/`. Relative barrel imports use explicit `.js` extensions so the emitted `dist/` runs cleanly under Node ESM (verified). CI builds shared before any typecheck/test (`.github/workflows/ci.yml`). The backend now imports runtime values from shared (the Zod schema, language list, error codes), so this had to be fixed — and it is.

## Deferred from: capture-timing change (sprint-change-proposal-2026-06-19)

- **Firefox `world:MAIN` minimum version** — the capture-timing fix relies on a `world:MAIN` content script (`timedtext-sniffer.content.ts`), which Firefox supports only from **v128**. The extension manifest currently declares `strict_min_version: 109`. Before any Firefox release, either raise `strict_min_version` to 128 or provide a Firefox-compatible capture path; on Chrome this is a non-issue. Tracked as a follow-up to the capture-timing correct-course, not part of that proposal's scope.

## Deferred from: code review of 1-7-card-limit-enforcement-and-remaining-count-display (2026-06-21)

- ~~**`hydrate()` full-replace can drop a just-saved card on a concurrent `/watch` SPA remount**~~ — **RESOLVED 2026-06-21 (retrospective follow-up, T-29).** Fixed at the storage boundary: `cards-repository.ts` now serializes writes through a promise-queue and `getAll()` awaits it, so a fresh `hydrate()` reads the disk only after any in-flight `add`/`remove` lands — the just-saved card can no longer be dropped (covered by `cards-repository.test.ts`). The deeper architectural change (hoist a single long-lived store so `hydrate()` runs once per page session instead of per navigation) remains deferred to Epic 3's sync engine — see considerations T-29.

## Deferred from: code review of story-2.1 (2026-06-22)

- **Vendor timeout does not cancel the underlying Google request** — `withTimeout` in `packages/backend/src/providers/translation-provider.ts` rejects after 2 s but the `@google-cloud/translate` v2 `.translate()` call keeps running (no `AbortController`). The ≤2 s client-latency NFR (AC3) is honored, but vendor work/quota is not bounded for a timed-out call. The v2 Basic client exposes no easy abort signal; revisit if/when vendor cost from hung calls becomes material, or if the provider is swapped for a transport that supports cancellation. Accepted MVP limitation.
