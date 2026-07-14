# E2E harness (Playwright + loaded extension)

Automates the browser checks that were manual-only under DD-11. A real Chromium
loads the **built** extension and drives it against a **local snapshot** of a
YouTube watch page — no live YouTube, so no flakiness from ads / A-B tests /
redesigns.

## Run it

```sh
# from repo root (or the worktree root)
pnpm --filter @say-again/shared build          # shared/ is consumed as compiled dist
pnpm --filter @say-again/extension build       # produces .output/chrome-mv3
pnpm --filter @say-again/extension e2e         # runs the tests

# one-shot build + run:
pnpm --filter @say-again/extension e2e:build

# watch it happen in a visible browser:
HEADED=1 pnpm --filter @say-again/extension e2e
```

First-time only, download the browser used to load extensions:

```sh
pnpm --filter @say-again/extension exec playwright install chromium
```

## How it works (the non-obvious parts)

- **`channel: 'chromium'`** in `fixtures.ts` is required — only that channel
  loads extensions in the new headless mode. The default bundled headless-shell
  can't. (Playwright + WXT docs, 2026.)
- **Extension path is `.output/chrome-mv3`** — WXT's Chrome build output. The
  extension must be built before the tests run; the fixture fails loudly if not.
- **Extension id** comes from the MV3 service-worker URL, resolved at runtime
  (never hardcode it).
- **The YouTube URL trick**: the content script only injects on
  `*://*.youtube.com/*`, so the page URL must stay on youtube.com. `context.route`
  intercepts the navigation and serves `pages/youtube-watch.html` instead — the
  URL is real, the bytes are ours and deterministic.

## Structure

- `fixtures.ts` — launches the persistent context with the extension, exposes
  `context` / `extensionId` / `openWatch(fixture?, videoId?)`, wires the route.
  `openWatch('name', 'VID')` opens `youtube.com/watch?v=VID` served from
  `pages/name.html` (default fixture: `youtube-watch`).
- `helpers.ts` — storage read/seed via the service worker, card + settings
  seeding, `openSidebar`, `selectCaption`.
- `pages/*.html` — local YouTube-watch snapshots (see the fixtures table in
  `COVERAGE.md`).
- `*.spec.ts` — the tests, one file per area (smoke, capture, dismiss, replay,
  save, sidebar, settings, navigation, limit).

**→ See [`COVERAGE.md`](./COVERAGE.md) for exactly what each test verifies,**
mapped to the MVP story, plus the helper/fixture reference.

## Not yet covered (next steps)

- **Playable-video fixture** unlocks the two known gaps: the real replay seek
  (Story 1.3 — `<video>` jumps to the phrase time) and hover-to-pause behavior
  (Story 1.6). A source-less `<video>` won't hold `currentTime`/`paused`. For the
  seek, also post the sniffer message
  `{ source: 'sayagain-sniffer', type: 'timedtext-body', body: <json3 string> }`
  before selecting to drive a deterministic timestamp.
- Epics 2–4 client flows against a **local fake backend** (translation, pending
  retry, token refresh, upgrade/portal tabs) — see the coverage map artifact.
- A tiny set of **canary** tests against the *real* YouTube, run on a schedule —
  their failure means YouTube changed its markup, not that the build broke.
- Wire `e2e:build` into CI (Linux: wrap in `xvfb-run`).

## Known issue found here

`save.spec.ts` has one `test.fixme` — the "Saved." confirmation banner never
paints (KI-1 in `docs/mvp/considerations.md`). Flip it back to `test` as the
regression check once the app is fixed.
