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
Build vars: `.env` / `.env.example`.

| Var | Required? | What it is |
|---|---|---|
| `WXT_BACKEND_URL` | yes (defaults to `http://localhost:3000`) | Base URL of the backend the extension calls. |
| `WXT_STRIPE_PAYMENT_LINK` | yes for billing (no default) | Stripe hosted Payment Link; unset means Upgrade opens nothing and shows a non-blocking error. |
| `WXT_REVIEW_RELAY_URL` | **optional** (defaults to `${WXT_BACKEND_URL}/review-player.html`) | The review card's embedded-player relay page. Override it only when the relay must be served from a different origin than the backend — e.g. the e2e harness, which has to serve it over **https**: a page on `https://www.youtube.com` cannot frame an `http://localhost` origin, because the browser blocks mixed content before the request is even made. |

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
