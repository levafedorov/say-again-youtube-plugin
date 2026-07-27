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
