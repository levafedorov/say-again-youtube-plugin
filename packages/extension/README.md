# @say-again/extension

The WXT (Manifest V3) browser extension — Vue 3 + Pinia + reka-ui, shadow-root mounted
UI on YouTube watch pages. The background service worker owns auth tokens and all
network calls; content scripts talk to it via messaging.

## Build & run

```bash
pnpm --filter @say-again/shared build       # prerequisite: shared is consumed as dist/
pnpm --filter @say-again/extension dev      # WXT dev server (HMR)
pnpm --filter @say-again/extension build    # production build → .output/chrome-mv3
```

Load unpacked from `.output/chrome-mv3` (`chrome://extensions` → Developer mode).
Build vars (`WXT_BACKEND_URL`, `WXT_STRIPE_PAYMENT_LINK`): `.env` / `.env.example`.

## Layout

- `src/entrypoints/` — `background`, `content/` (main UI incl. the rolling subtitle
  strip), `timedtext-sniffer.content` (MAIN-world json3 capture), `auth/`, `upgrade/`
- `src/lib/` — `adapters`, `capture`, `keyboard`, `languages`, `messaging`, `player-ui`,
  `profile`, `storage`, `sync`, `translation`, `upgrade`
- `src/stores/` — Pinia stores
- `src/components/` — Vue components (redesign surfaces)

## Tests

```bash
pnpm --filter @say-again/extension test        # Vitest unit tests (colocated)
pnpm --filter @say-again/extension e2e:build   # build + Playwright e2e suite
```

The e2e harness (fake backend on :3100, local YouTube snapshots, its own build in
`.output/chrome-mv3-e2e`) is documented in `e2e/README.md`; the test↔story map is
`e2e/COVERAGE.md`.
