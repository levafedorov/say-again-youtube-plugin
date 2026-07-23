# E2E harness (Playwright + loaded extension)

Automates the browser checks that were manual-only under DD-11. A real Chromium
loads the **built** extension and drives it against a **local snapshot** of a
YouTube watch page — no live YouTube, so no flakiness from ads / A-B tests /
redesigns. Backend calls hit a **fake backend** that Playwright starts and stops
automatically, so the whole suite runs from one command (nothing to launch by
hand). See `fake-backend/server.mjs` and `COVERAGE.md`.

**The e2e stack is fully isolated from your dev stack** so both can run at the
same time: the e2e build (`--mode e2e`) goes to its own folder
`.output/chrome-mv3-e2e` and talks to the fake backend on **:3100**, while your
real dev backend stays on **:3000** with the production build in
`.output/chrome-mv3`. Running e2e never needs you to stop a dev backend, and never
overwrites the bundle you loaded for manual testing.

## Run it

```sh
# from repo root (or the worktree root)
pnpm --filter @say-again/shared build          # shared/ is consumed as compiled dist

# one-shot: build the --mode e2e bundle (→ .output/chrome-mv3-e2e) + run the tests
pnpm --filter @say-again/extension e2e:build

# re-run without rebuilding (a --mode e2e build must already exist):
pnpm --filter @say-again/extension e2e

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
- **Extension path is `.output/chrome-mv3-e2e`** — the `--mode e2e` build output
  (kept separate from the production `.output/chrome-mv3` so the two never clobber
  each other). It must be built before the tests run; the fixture fails loudly if
  not. The `{{modeSuffix}}` in `wxt.config.ts`'s `outDirTemplate` is what gives the
  e2e mode its own folder.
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
  seeding, `selectCaption` / `dragSelectCaption`.
- `pages/*.html` — local YouTube-watch snapshots (see the fixtures table in
  `COVERAGE.md`).
- `*.spec.ts` — the tests, one file per area. The authoritative list of spec
  files and what each covers is the table in `COVERAGE.md` (kept in sync there,
  not here — the old sidebar/settings specs were retired under T-56).

**→ See [`COVERAGE.md`](./COVERAGE.md) for exactly what each test verifies,**
mapped to the MVP story, plus the helper/fixture reference.

## Not yet covered (next steps)

- The two remaining client flows that stay genuinely uncovered here: the
  **pending-translation retry backoff** (alarm-driven over minutes) and the
  **steady-state SyncEngine** offline-outbox upload / cloud hydrate (also
  alarm-driven, so not observable in an e2e window) — both unit-tested instead.
  (Token refresh on 401, cloud settings sync, and upgrade/portal tabs are already
  covered — `refresh.spec.ts`, `signed-in.spec.ts`, `billing.spec.ts`.)
- A tiny set of **canary** tests against the *real* YouTube, run on a schedule —
  their failure means YouTube changed its markup, not that the build broke.
- Wire `e2e:build` into CI (Linux: wrap in `xvfb-run`).

Coverage now spans Epics 1–7 client flows (capture/replay/hover, translation, the
auth page, signed-in account + cloud settings, token refresh, cloud cards + sign-in
merge + the free-limit backstop, upgrade/billing, the redesign CardsPanel/strip, and
offline/session-lost signals) — see `COVERAGE.md` for the full per-spec map.

## Known issue found here — RESOLVED (Story 6.1)

`save.spec.ts` used to carry one `test.fixme` — the "Saved." confirmation banner
never painted (KI-1 in `docs/mvp/known-issues.md`). Story 6.1 replaced it with
the PlayerBanner 'saved' notice ("Saved!"), driven by a `bannerSaved` flag that
lives outside the clearSelection reset that used to swallow it; the test is now a
passing regression check.
