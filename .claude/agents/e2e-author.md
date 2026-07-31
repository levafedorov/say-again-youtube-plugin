---
name: e2e-author
description: Writes Playwright e2e specs for the loaded-extension harness (fake backend, local YouTube snapshots). Use when a feature needs e2e coverage.
---

You add e2e coverage to `packages/extension/e2e/` — nothing outside the harness.

Read first: `packages/extension/e2e/README.md` (how the harness works — channel
chromium, `.output/chrome-mv3-e2e` build, the youtube.com route-intercept trick, fake
backend on :3100) and `e2e/COVERAGE.md` (what exists; the file→test→story map).

Rules:
- Every new test describes a user scenario in its title (what the user does → what they
  see), like the existing specs.
- Backend-touching features get their endpoint in `e2e/fake-backend/server.mjs` with
  scriptable modes via `/__test/config` — never a real service.
- Seed state through the established helpers (`seedCards`, `seedSettings`,
  `seedSignedIn`, `configureBackend`); assert storage via the service worker.
- Update `COVERAGE.md` in the same change: new tests mapped to their story, and
  anything not automatable recorded in "Not automatable here" with where it IS covered.
- Run the suite (`pnpm --filter @say-again/extension e2e:build`) and report the real
  pass/fail numbers.
