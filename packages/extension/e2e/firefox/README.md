# Firefox smoke run

**Updated:** 2026-08-05

A third harness, next to the Chromium snapshot suite (`../`) and the live-YouTube suite
(`../live/`). It answers exactly one question, mechanically and in seconds: **is the
Firefox add-on alive?** — installed by a real Firefox, injected on a youtube.com page,
mounted with its compiled bundle, and talking to its own background event page.

**It is a local command, not a CI gate.** Nothing runs it unless a human types it, and it
has only ever been run on Windows (see the `firefox-addon` job in
`.github/workflows/ci.yml` for why it is not wired in yet). CI builds the Firefox add-on
and runs AMO's validator over it; this run is the part somebody has to remember.

```sh
pnpm --filter @say-again/shared build          # shared/ is consumed as compiled dist
pnpm --filter @say-again/extension build:firefox
pnpm --filter @say-again/extension e2e:firefox         # headless, ~4 s
HEADED=1 pnpm --filter @say-again/extension e2e:firefox

# first time only — CI and a fresh clone install Chromium only
pnpm --filter @say-again/extension exec playwright install firefox
```

Measured on 2026-08-05 (Windows 11, Playwright 1.61.1, Firefox 151): **4 checks, 3.6–4.1 s
headless.** Two runs at once are safe and were proven so on the same day (both green, on
debugger ports 53060 and 53062): each run picks a free port and its own temp profile.

## What it checks, and why those four

| # | The scenario | What it proves |
|---|---|---|
| 1 | the user opens a YouTube watch page → SayAgain mounts on it | the whole chain: the add-on installed, Firefox matched `*://*.youtube.com/*`, the content script ran, the Vue app mounted |
| 2 | the mounted UI carries the real compiled bundle | the shadow root holds the app's compiled CSS (~27 KB), so this is the built product and not an empty host element |
| 3 | the page has no player → the user sees SayAgain say so | Vue actually **rendered**: the same "Subtitles not detected." assertion `../smoke.spec.ts` makes on Chromium, so a red here against a green there is a genuine engine difference |
| 4 | the mounted UI reaches the background event page | the add-on is alive *behind* the page too — sync, translation, sign-in and the toolbar switch all live in the background, and on Firefox that is the half most likely to die (`DW-86`) |

**Why #4 exists, and what it costs.** Without it this run was green with a background
script replaced by a bare `throw` — measured during the item-C review, all three other
checks passing. The evidence it uses is an **absence**: the content script's first act on
mount is to hydrate settings and pull the auth session
(`src/entrypoints/content/App.vue:1287,1291`), both through the background, and both log
`[SayAgain] failed to …` when it is not there. So the check asserts that our own code
logged no error, which means it **depends on that `[SayAgain]` prefix** — change the
wording of those two `console.error` calls and this check goes quiet rather than red. It
is the strongest signal available: Firefox MV3 exposes no background page and no service
worker to Playwright (see below), so there is nothing to ask directly.

## Exit codes — the middle one is the point

| Code | Meaning |
|---|---|
| `0` | every check passed |
| `1` | a check **failed**: Firefox ran the add-on and the add-on did not do its job |
| `2` | the run **could not decide**, because the evidence was not there: no Firefox build, a **stale** one, an **incomplete** one (its manifest names files that are not on disk — the shape a Ctrl-C'd build leaves), a damaged `manifest.json`, Playwright's Firefox not downloaded, or the snapshot page itself never rendered |

`2` exists because a green exit from a run that checked nothing is the failure `DW-89`
documents: it teaches people to re-run rather than read. The same reasoning makes the
build guard check **currency, not existence** — an add-on built before your change reports
the world as it was, and a pass from a stale folder is a lie. Every refusal names the one
command that fixes it.

Every failure says what did not happen, what that rules in and out, and what to look at
next. There is no path in this runner that prints a bare "timeout".

## The one hard limit: nothing here can seed state

Every seeding helper in the Chromium suite (`seedCards`, `seedSettings`, `seedSignedIn`,
`storageSet`) reaches `chrome.storage.local` through the MV3 **service worker**. Measured
on Firefox MV3 (Playwright 1.61.1 / Firefox 151, 2026-08-05):

- `context.serviceWorkers()` → empty (Firefox MV3 uses an event page, not a worker),
- `context.backgroundPages()` → empty as well,
- Playwright **cannot navigate to a top-level `moz-extension://` URL** — every `waitUntil`
  times out, while a `fetch()` of the same origin from an ordinary page answers 200.

So there is no context in which a test can run `browser.storage.local.set`, and **no
Firefox test may depend on seeded state**. That is why this folder holds a smoke run and
not a port of the 40-spec suite. A state-seeding bridge is deferred with two candidate
shapes (a hand-written modern RDP client, or a test-only bridge compiled into the
`--mode e2e` build — the second is the recommended direction, because it is
browser-agnostic and would let the existing specs run on both engines). See
`../COVERAGE.md` for what that leaves covered and where the rest is covered instead.

## Why it loads the production build

`.output/firefox-mv3`, not `.output/firefox-mv3-e2e`. This run talks to no backend, so the
fake backend would buy it nothing — and pointing at the same artifact `lint:firefox`
validates and `zip:firefox` ships means the add-on proven alive is the add-on shipped.

## The dependency, and the escape hatch

Playwright cannot load a Firefox extension the way it loads a Chromium one
(`--load-extension` is a Chromium flag). Firefox's route is its remote debugging protocol:
launch with `--start-debugger-server <port>`, connect, call `installTemporaryAddon`.
[`playwright-webextext`](https://www.npmjs.com/package/playwright-webextext) is a thin
wrapper around those two steps, pinned **exactly** at `0.0.5` in `package.json` (no
caret).

Its risks, written here because this is where the next person looks:

- one maintainer, still on a `0.0.x` line; `0.0.5` published 2026-04-06;
- ~9,470 downloads a week — used, but not so widely that a break would be noticed for us;
- ~400 lines in total.

The mitigation is that it is small and boring, and **vendoring it is a day's work, not a
project**: `node_modules/playwright-webextext/dist/firefox_{browser,remote,rdpclient}.js`
is the reference to copy from (its RDP client is itself a vendored copy of web-ext 7.1.1's).
If it goes stale against a future Playwright, vendor it rather than dropping Firefox
coverage.

## Traps already paid for

Five packaging facts the feasibility spike bought, kept in `harness.mjs`'s header so they
are not rediscovered: `tslib` is required at runtime, `@playwright/test` must be installed
even as an "optional" peer, `launchPersistentContext('')` throws `ENOENT: mkdir ''`, a
forward-slash extension path throws `NS_ERROR_FILE_UNRECOGNIZED_PATH` on Windows, and the
debugger port must be explicit if you want it in a failure report.

Two more found while building this runner, both measured:

- **On an add-on install failure Firefox is still running and still holds the temp
  profile**, so deleting it answers `EPERM` — and an unhandled `EPERM` from the cleanup
  replaces the real reason on screen. Every profile deletion is therefore retried and then
  swallowed, on the success path as much as the failure path (a bare `rmSync` after a
  passing run would turn "4 passed" into an `EPERM` stack trace and a non-zero exit).
  Playwright kills the browser it launched when the Node process exits, so **no browser**
  is leaked — but the ~20 MB profile **directory** does stay behind on any path that is not
  a clean finish, including a Ctrl-C. Nothing else removes them, so each run first sweeps
  `sayagain-firefox-e2e-*` directories older than an hour out of the temp folder.
- **A content script's console output and its uncaught errors DO reach Playwright's page
  console listener on Firefox**, naming the `moz-extension://…/content.js` file and line.
  A mount failure prints those lines, and they are usually the whole answer.
