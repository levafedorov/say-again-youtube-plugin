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

## Files

- `fixtures.ts` — launches the persistent context with the extension, exposes
  `context` / `extensionId` / `openWatch(fixture?)` fixtures, wires the route.
  `openWatch('name')` serves `pages/name.html` (default: `youtube-watch`).
- `pages/youtube-watch.html` — bare snapshot, no player (degraded-state case).
- `pages/youtube-watch-player.html` — snapshot with `#movie_player` and a
  `.ytp-caption-segment` caption line (phrase-capture case).
- `smoke.spec.ts` — overlay mounts; degraded banner when no player.
- `capture.spec.ts` — drag-select a caption line → phrase card with that text.

## Not yet covered (next steps)

- **Correct replay time**: select a word → Play → the `<video>` seeks to the
  spoken time. Recipe: `page.evaluate` to post the sniffer message
  `{ source: 'sayagain-sniffer', type: 'timedtext-body', body: <json3 string> }`
  before selecting, then assert the seek. Needs a *seekable* `<video>` in the
  snapshot (a source-less element won't hold `currentTime`).
- A tiny set of **canary** tests against the *real* YouTube, run on a schedule —
  their failure means YouTube changed its markup, not that the build broke.
- Wire `e2e:build` into CI (Linux: wrap in `xvfb-run`).
