// Barrel for the @say-again/shared cross-package contract.
// IMPORTANT: after changing anything under src/, re-run `pnpm --filter shared build`
// so the backend/extension typecheck and Vitest resolve the compiled dist/ output
// (package.json `exports` points at ./dist, not ./src — see Story 2.1 "shared/ build trap").
export * from './errors.js'
export * from './languages.js'
export * from './translate.js'
export * from './auth.js'
export * from './cards.js'
export * from './profile.js'
export * from './srs/index.js'
// Product analytics (DD-32): the event union, the EVENT_PROPS allowlist and the
// scrubber that applies it. Exported from here because BOTH sides of the wire run it
// — the extension inside `track()`, the backend again before forwarding — and two
// copies of a privacy allowlist is exactly how one of them goes stale.
export * from './analytics.js'
