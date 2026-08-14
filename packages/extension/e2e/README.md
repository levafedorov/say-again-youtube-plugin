# E2E harness (Playwright + loaded extension)

**Updated:** 2026-08-14

Automates the browser checks that were manual-only under DD-11. A real Chromium
loads the **built** extension and drives it against a **local snapshot** of a
YouTube watch page — no live YouTube, so no flakiness from ads / A-B tests /
redesigns. Backend calls hit a **fake backend** that Playwright starts and stops
automatically, so the whole suite runs from one command (nothing to launch by
hand). See `fake-backend/server.mjs` and `COVERAGE.md`.

**The e2e stack is fully isolated from your dev stack** so both can run at the
same time: the e2e build (`--mode e2e`) goes to its own folder
`.output/chrome-mv3-e2e` and talks to a fake backend on **its own port**, while
your real dev backend stays on **:3000** with the production build in
`.output/chrome-mv3`. Running e2e never needs you to stop a dev backend, and never
overwrites the bundle you loaded for manual testing.

**And it is isolated from the OTHER copies of this repository on your machine —
one worktree, one port, one build, one run at a time.** That rule is `DD-37`, it
is enforced by `run.mjs`, and the section below is the one to read when a run
refuses to start.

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

Both are still **one command with nothing to launch by hand** — they now go through
one launcher, `run.mjs`, which picks this worktree's port, takes its lock, builds
against that port and starts Playwright. It prints both facts on its first line, so
two consoles side by side are tellable apart:

```
e2e: port 3183 · output C:\…\say-again-chore-e2e-occupancy\packages\extension\.output\chrome-mv3-e2e
```

**A plain `e2e` will build by itself in exactly one case**, and says so when it does: when
the bundle already in `.output/chrome-mv3-e2e` was built to call a *different* port from
the one this worktree now uses. The port is compiled into the bundle, so such a build
cannot reach the fake backend at all — and it would not say that, it would fail thirty
specs about the product. You meet this once per worktree that already had an e2e build
from before this rule (they were all made against `:3100`), and again if you ever change
`.output/.e2e-port` by hand.

Playwright's own arguments still work — put them after a `--`, which pnpm strips on
the way through:

```sh
pnpm --filter @say-again/extension e2e -- --grep "capture"
pnpm --filter @say-again/extension e2e -- e2e/capture.spec.ts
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

## When a run refuses to start (occupancy — DD-37)

**The trap this replaced, because it is the reason the rule exists.** The port
(`:3100`) and the build folder (`.output/chrome-mv3-e2e`) used to be fixed for the
whole machine, and the port is **compiled into the build** (`host_permissions` and
`BACKEND_URL` both come from `WXT_BACKEND_URL`). So any two runs anywhere on the
machine shared one server and one folder — and none of that announced itself.
Measured: a run died with `Built e2e extension not found` because another agent's
`e2e:build` deleted the directory under it; two more never started, on *port 3100
already used*; and an **orphaned** runner from a dead session kept POSTing
`/__test/reset` into a live run — dozens of resets inside one test, one spec failing
reproducibly when run in isolation. That last one is the expensive part: **every one
of those failures reads as product breakage**, so a red run stops meaning anything
and everybody learns to re-run instead of read.

The rule now: **the worktree is the unit of occupancy.**

- **One port per worktree.** The primary clone keeps **`:3100`**. Every linked
  worktree (`git worktree`, i.e. every track under `../say-again-<slug>`) derives its
  own port in **3101–3190** from its absolute path and remembers it in
  `.output/.e2e-port`, so it never moves and `pnpm e2e` reuses the build `e2e:build`
  made.
- **One run at a time per worktree,** held by an exclusive lock at
  `.output/.e2e-lock` that names its holder. It does not queue and it does not slide
  to another port.

Two runs in one worktree are **not** made safe by giving them separate ports: they
would be compiling one working tree that somebody else is editing, which is
nondeterministic *without saying so* — strictly worse than a collision, because a
collision at least announces itself. The way to run two suites at once is a second
worktree, which is the shape a batch already has.

**What to do when you see one of these:**

| Exit | What it means | What to do |
|---|---|---|
| **2** — `e2e: BUSY — this worktree's e2e stack is held by pid N, held for Xm Ys …, from …` | Another run in **this same folder** is live. It is not a bug and it is not your build being broken. | Wait for it, or run yours in a **second worktree** (`node scripts/wt.mjs new …`), which gets its own port and its own lock for free. A lock left by a process that has since **died** is broken by itself on the next attempt, and so is one left before the machine last booted — see *the one case you may have to clear by hand*, below. |
| **3** — `e2e: PORT N IS OCCUPIED but no live run holds this worktree's lock …` | Something is sitting on this worktree's port while holding no lock, and it is one of **three** things with opposite remedies: an orphan (a `fake-backend/server.mjs` or hand-typed `playwright test` left by a killed session), **another worktree** whose own port happens to hash to the same number, or an unrelated program. | Find out which, with the command the message prints (`netstat -ano \| findstr :N`, then `tasklist /FI "PID eq <pid>"`; on macOS/Linux `lsof -i :N`). Orphan or unrelated program → stop it. **Another worktree's healthy run → leave it alone** and give *this* tree a different number instead: put a free port between 3101 and 3190 into `.output/.e2e-port`, then start again (the bundle is rebuilt against the new number by itself, because the port is compiled into it). **The launcher deliberately never slides to the next free port** — sliding past an orphan is exactly how this condition stayed invisible. |
| **1** | The suite genuinely failed, or the build did. | Read it as a product result. |

**Two ports for two worktrees can be the same port.** Each linked worktree derives its
number from a hash of its own path into a range of ninety, so a clash is unlikely but
not impossible — with half a dozen trees on the machine it is a few per cent, and it has
been reproduced with real slugs from this repository. A clash is **not** a silent one:
whichever run starts second is refused with exit 3 above, never quietly sharing the other
one's fake backend. The remedy is in that row — a different number for one of the two
trees, in its `.output/.e2e-port`.

**The one case you may have to clear by hand: a reused process id.** A run that is killed
cannot release its lock, so a leftover lock file naming a dead process is an everyday
event (the harness's own unit tests produce one). The launcher breaks such a lock by
itself — *unless the machine has since given that number to something else*, which
operating systems are free to do. Locks written before the last boot are recognised as
stale whatever the number says, so the common shape of this (killed on Friday, restarted
over the weekend) is handled. A number recycled inside one uninterrupted session is not,
because no portable check can tell. That is why the exit-2 message prints the lock file's
own path: **if the process it names is plainly not an e2e run, delete `.output/.e2e-lock`
and start again.**

**Do not start the suite by hand.** `playwright test -c e2e/playwright.config.ts`
takes no lock and would happily share a fake backend with somebody else's live run,
so the config **refuses** to start without the launcher's environment and prints the
command to type instead. Likewise a hand-started `node fake-backend/server.mjs` is
detected only as a busy port with no lock — loud, but attributed to nobody.

Two traps that catch people driving Playwright directly, both of which produce a
*wrong result* rather than an error:

- **`playwright test --list` STARTS THE FAKE BACKEND.** It reads as a dry run — "just
  list the tests" — but Playwright brings the `webServer` up before it can load the
  config's test files, and if the listing process is then killed the server can outlive
  it. That leaves a live fake backend on this worktree's port owning no lock: the exact
  orphan this whole section exists to eliminate, manufactured by the tool meant to
  inspect the suite. It happened while these very tests were being written. If you need
  a harmless argument to prove the launcher starts, use **`--help`** — it prints and
  exits without touching the web server.
- **The unit tests take the real worktree lock,** for a fraction of a second each.
  `pnpm --filter @say-again/extension test` runs `occupancy.test.mjs` and
  `run.test.mjs`, which acquire and release the genuine `.output/.e2e-lock` — there is
  no way to test a lock honestly without holding one. So a `pnpm e2e` started at
  exactly that instant is refused with exit 2, naming a Vitest worker as the holder.
  **That is correct behaviour, not a bug**, and it clears the moment the unit run ends;
  it is written down here because it looks alarming the first time you meet it.

**`e2e:live` and `e2e:firefox` are untouched by all of this**, deliberately: both
drive the **production** build (`.output/chrome-mv3`, `.output/firefox-mv3`), start no
fake backend and bind no port.

## How it works (the non-obvious parts)

- **The port, the lock and the backend origin come from `run.mjs`** and from nowhere
  else. `occupancy.mjs` answers *which port is this worktree's* and *who holds it*;
  `run.mjs` is the only sanctioned entry point and passes the answers down as
  environment: `WXT_BACKEND_URL` to the **build child**, `SAYAGAIN_E2E_PORT` +
  `SAYAGAIN_E2E_BACKEND_URL` to the **Playwright child**. Neither is ever exported
  into your shell, and that is load-bearing rather than tidy: under Vitest
  `import.meta.env` mirrors `process.env` unfiltered, so an exported
  `WXT_BACKEND_URL` would silently change what `wxt.config.test.ts` and
  `build-targets.acceptance.test.ts` compute for the e2e manifest and turn a green
  unit suite red for a reason nobody would find. Both modules are unit-tested
  (`occupancy.test.mjs`, `run.test.mjs`) — and note `vitest.config.ts` carries a
  third include pattern, `e2e/*.test.mjs`, without which those tests would not be
  skipped, they would be **invisible**.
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
     pointing the relay straight at the fake backend's port simply never loads.
  2. The relay **must not share the host page's origin at all**: YouTube's embed
     refuses to play when its immediate parent is youtube.com (A-21). Being a
     separate origin from both youtube.com and the extension is the entire reason
     the relay exists, so the harness has to preserve that or it would be proving
     something the real product never does.

  The e2e build points `WXT_REVIEW_RELAY_URL` at that host. The page served there
  is a **local stub** that speaks the real relay's `sayagain-review-player`
  protocol while driving a `<div>` instead of a YouTube iframe — so no spec
  touches real YouTube. See the review-player harness notes in `COVERAGE.md`.
- **Cards seeded into the fake CLOUD need real uuids, and `makeCard` now mints one.**
  `listCards` validates every item of the `GET /cards` response against `CardSchema`,
  whose `id` is `z.uuid()`, and **one** invalid item fails the **whole list** — the pass
  then skips hydration and says so only in a `console.warn` inside the service worker.
  Nothing validates what is already on disk, so the failure is completely silent and a spec
  that depends on that hydrate goes green having tested nothing. `makeCard` used to mint
  `seed-0001`; it now mints `00000000-0000-4000-8000-<i>`, so a seed taken from the helper
  is safe by construction. **A spec that writes its own id still has to spell a real uuid**
  — see the three cards at the top of `hydration-chase.spec.ts`.
  **And "it is only a LOCAL seed" is not an exemption once the spec is signed in.** Every
  worker start runs the sign-in merge before the first sync pass (`background.ts` —
  `runMergeOnce()` then `runSync()`), and that merge bulk-uploads whatever is in
  `local:cards`. A made-up id seeded locally is therefore in the fake cloud seconds later,
  and from that moment every `GET /cards` in that test carries it and every hydration is
  rejected. Local-only laxity is safe **only** in a signed-out spec.
- **A spec that depends on a hydrate needs a positive control.** Seed a card the **cloud
  alone** has and assert it reaches the screen or the local store. Without one, a hydration
  that never runs is indistinguishable from one that runs and changes nothing. Counting
  `cardsGet` is **not** that control: it proves the list was *fetched*, never that it was
  *applied*. Both `hydration-chase.spec.ts` and `review-sync.spec.ts` carry one, and the
  second was rewritten around this after the counting version was shown to stay green
  against a build with the DD-26 merge deleted.
- **The fake backend may be STRICTER than the real one; it may never be LOOSER**
  (`dd.md` DD-11). The asymmetry is the whole rule. A fake that refuses something the
  real backend accepts breaks loudly the same afternoon somebody writes it; a fake that
  *accepts* something the real backend refuses is invisible — the client can lose a
  required header and every spec here stays green over a regression that reaches every
  user. Three rules are enforced for that reason, and none is switchable through
  `/__test/config`, because a switch is exactly how the fake would go soft again:
  1. **`POST /translate` refuses a body whose media type is not `application/json`**
     with `400 { error: { code: 'validation_failed', … } }`, tolerating parameters and
     casing exactly as the real route does — so `application/json; charset=utf-8` passes
     and an **absent** header does not. The refusal happens before the body is read and
     is counted as `translateBadMediaType` on `GET /__test/state`; `translate` itself
     does **not** advance, so a spec asserting "the vendor was called once" can never be
     satisfied by a refusal.
  2. **`OPTIONS` on any path is answered `204`** with the same
     `Access-Control-Allow-Methods`, `Access-Control-Allow-Headers`,
     `Access-Control-Max-Age` and `Vary` the real global middleware sets, and the same
     byte-exact extension-origin reflection: an `https://` origin gets no
     `Access-Control-Allow-Origin` at all, and `Access-Control-Allow-Credentials` is
     never set. It is **one global preamble**, not a per-route header — a per-route copy
     is how the real backend came to have no `OPTIONS` handler at all, and that omission
     made every backend call fail on Firefox (translation, sync, sign-in, billing). The
     header **values are Hono's bytes**, bare commas and all, not an RFC-equivalent
     respelling: the licence is *stricter, never looser, and never merely different* —
     one divergence accepted as harmless is how the mirror stops being a mirror.
  3. **Request bodies are capped, in the real backend's shape** (DD-41, added 2026-08-14
     with the `DW-147` fix). One **16 KB** global cap before routing, exactly one
     exact-path opt-out — `/cards/bulk`, carrying its own `MAX_BULK_BODY_BYTES` — plus
     that route's `BULK_CHUNK_BUDGET_BYTES` and `MAX_BULK_CARDS` bounds, all answering
     `400 validation_failed`. **`/__test/*` is outside all of it**: it is the harness's
     control plane, not the product's API, so seeding sixty cloud cards is not a client
     sending an over-cap request. This rule is the reason the other two are worth writing
     down: until it existed the fake capped **nothing**, and `merge.spec.ts` went green for
     months over a request the real service refused with a 400 — after which the sign-in
     hydrate deleted the user's local cards. One check is deliberately **stricter** than
     the real service, which is the one direction allowed: a body above
     `BULK_CHUNK_BUDGET_BYTES` is refused because the CLIENT promised never to build one,
     so that refusal can only ever catch a client regression.

  The error **message** is the fake's own wording on purpose: what a client branches on
  is the status and the code, and the human-readable string keeps its single home in the
  real route. If a spec ever goes red against one of these rules, the finding is about the
  **client**. Loosening the fake back is not an available answer. What holds all three
  rules in place is `fake-backend-contract.spec.ts` — the one spec here that tests the
  harness rather than the product.
- **A spec cannot `import` from `@say-again/shared`, and the failure is total rather than
  partial.** The package is ESM-only (its `exports` declare an `import` condition and no
  `require` one) while Playwright loads `*.spec.ts` through CommonJS, so
  `import { MAX_BULK_BODY_BYTES } from '@say-again/shared'` throws
  `No "exports" main defined` at **load** time — the whole file errors before a single test
  runs, and a file that never loads reports no tests rather than a failure. The fake
  backend imports it happily, because it is a real `.mjs` module. So when a spec needs a
  number that lives in `shared`, it **asks the fake for it**: `GET /__test/limits`, wrapped
  as `backendLimits(request)`. That is better than the copy the restriction would otherwise
  force — the assertion is then made against the number the server actually enforces, one
  hop from `shared`'s single definition site.

## Structure

- `occupancy.mjs` — who owns the e2e stack, and on which port: `e2ePort()`,
  `backendOrigin()`, `acquire(label)` (throws `E2eBusyError` carrying the holder's
  pid / start time / label / cwd), plus `LOCK_PATH` and `PORT_FILE`. Starts no
  process; it only answers questions and hands out the lock.
- `run.mjs` — the launcher both package scripts go through. Prints the port and the
  output folder, takes the lock, refuses a busy worktree (exit 2) or an occupied port
  with no lock (exit 3), builds `--mode e2e` against the right origin when asked, then
  runs Playwright. See the occupancy section above.
- `fixtures.ts` — launches the persistent context with the extension, exposes
  `context` / `extensionId` / `openWatch(fixture?, videoId?)` / `openHome()`,
  wires the routes. `openWatch('name', 'VID')` opens `youtube.com/watch?v=VID`
  served from `pages/name.html` (default fixture: `youtube-watch`). `openHome()`
  is its no-video twin: it opens `youtube.com/` from `pages/youtube-home.html`,
  which is where the dashboard surface (right-edge tab + cards deck) mounts.
  It also fulfils the `https://relay.sayagain.test` review-relay route.
  On teardown it **closes every page before closing the context**, which kills the timers
  those pages leave running — chiefly the landing watcher a deck jump arms, polling every
  50 ms for five minutes against a `<video>` that never gains metadata in a snapshot
  (`DW-89`). **It does not remove `Tearing down "context" exceeded the test timeout of
  30000ms`, and must not be read as having done so.** Measured 2026-08-10 on
  `ad-quiescence.spec.ts:43` alone: the pages closed in 17 ms and `context.close()` still
  took 30.6 s — and with the page-closing removed as a control, 30.7 s, the same. Whatever
  holds the context open outlives the pages, so `DW-89` keeps that half in full.
- `helpers.ts` — storage read/seed via the service worker, card + settings
  seeding, `selectCaption` / `dragSelectCaption`, `seedSignedIn`, the fake
  backend's control API (`resetBackend` / `configureBackend` / `backendState`)
  and the SPA-navigation drivers (`simulateYtNavigate` / `simulateUrlChangeOnly`).
- `pages/*.html` — local YouTube snapshots: watch pages plus the home feed (see
  the fixtures table in `COVERAGE.md`).
- `fake-backend/server.mjs` — scripted API responses, a real **served page** (the
  review-player relay, `/review-player.html` + `/review-player.js`, since Epic 12), and
  the parity rules above: a global CORS preamble, the `/translate` media-type gate and the
  body-size caps, all unconditional. It is neither only a JSON stub nor only a permissive
  one. It also answers `GET /__test/limits` with the caps it enforces, because a spec
  cannot import them (see the ESM/CommonJS note above).
- `*.spec.ts` — the tests, one file per area. The authoritative list of spec
  files and what each covers is the table in `COVERAGE.md` (kept in sync there,
  not here — the old sidebar/settings specs were retired under T-56).
- `*.test.mjs` — a different animal entirely, and the distinction matters: these are
  **Vitest** unit tests of the harness's own plumbing (`occupancy.test.mjs`,
  `run.test.mjs`), run by `pnpm --filter @say-again/extension test`. They start no
  browser. Playwright never picks them up (its `testMatch` is `**/*.spec.ts`), and
  Vitest picks them up only because `vitest.config.ts` names `e2e/*.test.mjs` —
  without that pattern they would not be skipped, they would be invisible.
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
  secrets, because everything it talks to is local. A CI runner is a fresh clone, so it
  is a *primary* worktree: it keeps `:3100`, its lock is uncontested, and the job's
  command is unchanged. `live/` is deliberately **excluded** from CI — it drives real
  youtube.com, spends minutes waiting out real ads, and can end INCONCLUSIVE, which is
  not an outcome a robot can act on.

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
