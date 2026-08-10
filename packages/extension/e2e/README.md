# E2E harness (Playwright + loaded extension)

**Updated:** 2026-08-09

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

And the Firefox smoke run, which is a separate command against a separate build
(`firefox/`, added 2026-08-05 — it proves the **Firefox** add-on installs and mounts, and
it seeds no state):

```sh
pnpm --filter @say-again/extension build:firefox
pnpm --filter @say-again/extension e2e:firefox        # headless, ~4 s
pnpm --filter @say-again/extension exec playwright install firefox   # first time only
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
- **The review relay lives on a THIRD origin** — `https://relay.sayagain.test`, a
  host that does not exist, route-fulfilled by `fixtures.ts` from the fake
  backend's own `/review-player.html` + `/review-player.js`. This surprises
  everyone, and it is deliberate, for two separate reasons:
  1. A page on `https://www.youtube.com` **cannot frame `http://localhost`** —
     the browser blocks the mixed-content request before it is ever made, so
     pointing the relay straight at `:3100` simply never loads.
  2. The relay **must not share the host page's origin at all**: YouTube's embed
     refuses to play when its immediate parent is youtube.com (A-21). Being a
     separate origin from both youtube.com and the extension is the entire reason
     the relay exists, so the harness has to preserve that or it would be proving
     something the real product never does.

  The e2e build points `WXT_REVIEW_RELAY_URL` at that host. The page served there
  is a **local stub** that speaks the real relay's `sayagain-review-player`
  protocol while driving a `<div>` instead of a YouTube iframe — so no spec
  touches real YouTube. See the review-player harness notes in `COVERAGE.md`.
- **Cards seeded into the fake CLOUD need real uuids — `makeCard`'s `seed-0001`
  ids silently disable hydration.** Seeding those ids into *local* storage is fine;
  nothing validates what is already on disk. But `listCards` validates every item of
  the `GET /cards` response against `CardSchema`, whose `id` is `z.uuid()`, and **one**
  invalid item fails the **whole list** — the pass then skips hydration and says so only
  in a `console.warn` inside the service worker. A spec that seeds the cloud with
  `makeCard` / `makeDueCards` is therefore testing a hydration that never happens, and
  it goes green. Two rules follow: give cloud seeds real uuids, and give any spec that
  depends on a hydrate a **positive control** — a cloud-only card that must appear on
  screen — so an empty hydration cannot pass for a working one. Counting `cardsGet` is
  not that control: it proves the list was *fetched*, never that it was *applied*.
  (`DW-131` tracks the specs still carrying this.)

## Structure

- `fixtures.ts` — launches the persistent context with the extension, exposes
  `context` / `extensionId` / `openWatch(fixture?, videoId?)` / `openHome()`,
  wires the routes. `openWatch('name', 'VID')` opens `youtube.com/watch?v=VID`
  served from `pages/name.html` (default fixture: `youtube-watch`). `openHome()`
  is its no-video twin: it opens `youtube.com/` from `pages/youtube-home.html`,
  which is where the dashboard surface (right-edge tab + cards deck) mounts.
  It also fulfils the `https://relay.sayagain.test` review-relay route.
- `helpers.ts` — storage read/seed via the service worker, card + settings
  seeding, `selectCaption` / `dragSelectCaption`, `seedSignedIn`, the fake
  backend's control API (`resetBackend` / `configureBackend` / `backendState`)
  and the SPA-navigation drivers (`simulateYtNavigate` / `simulateUrlChangeOnly`).
- `pages/*.html` — local YouTube snapshots: watch pages plus the home feed (see
  the fixtures table in `COVERAGE.md`).
- `fake-backend/server.mjs` — scripted API responses AND, since Epic 12, a real
  **served page**: the review-player relay (`/review-player.html` +
  `/review-player.js`). It is no longer only a JSON stub.
- `*.spec.ts` — the tests, one file per area. The authoritative list of spec
  files and what each covers is the table in `COVERAGE.md` (kept in sync there,
  not here — the old sidebar/settings specs were retired under T-56).
- `live/` — the deliberate opposite of everything above: the production build
  against **real youtube.com**, run by hand. It exists because a snapshot has no
  YouTube router, no embedded player and no ads, so a whole class of behaviour is
  invisible here. Run it after touching navigation, seeking or the review player:
  `pnpm --filter @say-again/extension e2e:live`. It is a separate runner (plain
  `.mjs`, not `*.spec.ts`), so it never joins the run above. See
  [`live/README.md`](./live/README.md) — especially its list of traps, each of
  which produces a wrong result rather than an error.
- `firefox/` — the **third** harness, and the smallest: the built **Firefox** add-on
  (`.output/firefox-mv3`) in a real Firefox, against the same local snapshots as this
  suite. It answers one question mechanically — *is the Firefox add-on alive?* — in about
  four seconds: installed, injected on youtube.com, mounted, with the compiled bundle
  inside its shadow root, and answering from its background event page.
  `pnpm --filter @say-again/extension e2e:firefox`. It is a plain
  `.mjs` runner (like `live/`), so it never joins the Playwright run above.
  **It seeds no state and cannot**: every seeding helper here goes through the MV3 service
  worker, and Firefox MV3 has none that Playwright can see — see
  [`firefox/README.md`](./firefox/README.md) and the Firefox section of `COVERAGE.md`.
  CI runs the Firefox **build + AMO validator**, not this smoke run; the reason is written
  in the `firefox-addon` job.
- **This suite runs in CI**, in its own `e2e` job (`.github/workflows/ci.yml`): build the
  shared package → `playwright install chromium --with-deps` → `e2e:build`. It needs no
  display server (the new headless mode loads the extension itself, no `xvfb`) and no
  secrets, because everything it talks to is local. `live/` is deliberately **excluded**
  from CI — it drives real youtube.com, spends minutes waiting out real ads, and can end
  INCONCLUSIVE, which is not an outcome a robot can act on.

**→ See [`COVERAGE.md`](./COVERAGE.md) for exactly what each test verifies,**
mapped to the MVP story, plus the helper/fixture reference.

## Not yet covered (next steps)

- The two remaining client flows that stay genuinely uncovered here: the
  **pending-translation retry backoff** (alarm-driven over minutes) and the
  **steady-state SyncEngine** offline-outbox upload / cloud hydrate (also
  alarm-driven, so not observable in an e2e window) — both unit-tested instead.
  The second of those is **narrower than it used to be**: an outbox enqueue wakes
  the worker immediately, so the outbox-driven pass IS drivable here, and
  `hydration-chase.spec.ts` uses the fake backend's `cardsGet: { mode: 'hold' }` to
  put a real save inside a pass's `GET /cards` round trip — the card must not
  disappear, and the follow-up sync must go out in seconds rather than at the next
  minute (DW-51 / AC-C.4). What is still out of reach is the *clock*: a pass nothing
  but the alarm could have started.
  (Token refresh on 401, cloud settings sync, and upgrade/portal tabs are already
  covered — `refresh.spec.ts`, `settings-window.spec.ts`, `billing.spec.ts`.)
- A tiny set of **canary** tests against the *real* YouTube, run on a schedule —
  their failure means YouTube changed its markup, not that the build broke.

Coverage now spans Epics 1–12 client flows. Epics 1–7: capture/replay/hover,
translation, the auth page, signed-in account + cloud settings, token refresh, cloud
cards + sign-in merge + the free-limit backstop, upgrade/billing, the redesign
CardsPanel + rolling strip, and the offline/session-lost signals. Since then:
**Epic 8** — solid subtitle plates, deck replay reopening the saved card as a prefilled
replica, and the in-card sand karaoke; **Epic 9** — theme following YouTube light/dark
and the dashboard deck on no-video pages; **Epic 10** — the mount-settle boundary and
ad quiescence; **Epic 11** — genuine in-page SPA navigation (driven through YouTube's
own `yt-navigate-finish` event, plus the URL watchdog fallback); **Epic 12** — the
spaced-repetition review session, rating sync with last-write-wins, and the review
card's own player over the relay. See `COVERAGE.md` for the full per-spec map.
