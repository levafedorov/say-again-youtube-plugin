import { test as base, chromium, type BrowserContext, type Page } from '@playwright/test'
import path from 'node:path'
import fs from 'node:fs'

// The WXT build output for Chrome (Manifest V3). The e2e build (`--mode e2e`) goes
// to its OWN folder `chrome-mv3-e2e` so it never overwrites the dev/production
// `chrome-mv3` bundle a human has loaded for manual testing. `wxt build --mode e2e`
// must run first; the context fixture asserts this with a clear message rather than
// a cryptic "extension failed to load".
const EXTENSION_PATH = path.resolve(__dirname, '../.output/chrome-mv3-e2e')
const PAGES_DIR = path.resolve(__dirname, 'pages')

// The fake backend's origin for THIS worktree. The port is decided by the launcher
// (`e2e/run.mjs`, dd.md DD-37) and handed down; Playwright's config refuses to start
// without it, so it is always set by the time a fixture runs.
const FAKE_BACKEND = process.env.SAYAGAIN_E2E_BACKEND_URL

// A youtube.com/watch URL — the content script matches `*://*.youtube.com/*`,
// so the URL must stay on youtube.com for Chrome to inject it. The BYTES are
// served from a local fixture (see the route below), so no live YouTube is ever
// hit and the DOM is deterministic. `?fixture=<name>` picks which snapshot.
const WATCH_URL = 'https://www.youtube.com/watch?v=SMOKE_TEST'

function fixtureHtml(name: string): string {
  // Only allow simple names — the value comes from a URL query param.
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`Bad fixture name: ${name}`)
  return fs.readFileSync(path.join(PAGES_DIR, `${name}.html`), 'utf8')
}

export const test = base.extend<{
  context: BrowserContext
  extensionId: string
  openWatch: (fixture?: string, videoId?: string) => Promise<Page>
  openHome: () => Promise<Page>
  autoResetBackend: void
}>({
  // Auto fixture: reset the fake backend to defaults before EVERY test, in every
  // file, so one test's scripted responses never leak into the next. (A file-scope
  // test.beforeEach in this shared module would only bind to the first importing
  // spec — an auto fixture binds to all.) Runs during fixture setup, before each
  // spec's own beforeEach, so a beforeEach may still configure the backend after.
  autoResetBackend: [
    async ({ request }, use) => {
      await request.post(`${FAKE_BACKEND}/__test/reset`).catch(() => {})
      await use()
    },
    { auto: true },
  ],
  context: async ({}, use) => {
    if (!fs.existsSync(path.join(EXTENSION_PATH, 'manifest.json'))) {
      throw new Error(
        `Built e2e extension not found at ${EXTENSION_PATH}.\n` +
          'Build it first: `pnpm --filter @say-again/extension e2e:build` ' +
          `(the \`--mode e2e\` build, targeted at this worktree's fake backend ${FAKE_BACKEND}).`,
      )
    }

    const context = await chromium.launchPersistentContext('', {
      // `channel: 'chromium'` is what lets extensions load in the new headless
      // mode (confirmed against Playwright + WXT docs). Set HEADED=1 to watch it.
      channel: 'chromium',
      headless: !process.env.HEADED,
      args: [
        `--disable-extensions-except=${EXTENSION_PATH}`,
        `--load-extension=${EXTENSION_PATH}`,
        // Let the hover-to-pause fixture's <video> start playing without a user
        // gesture, so hovering can pause it (Story 1.6 behavior).
        '--autoplay-policy=no-user-gesture-required',
      ],
    })

    // Serve the local YouTube-watch snapshot for ANY youtube.com/watch
    // navigation. Deterministic body, real youtube.com URL → content script
    // injects, no A/B tests or ads or redesigns to fight. `?fixture=<name>`
    // selects the snapshot file (defaults to youtube-watch).
    await context.route('https://www.youtube.com/watch**', (route) => {
      const name = new URL(route.request().url()).searchParams.get('fixture') ?? 'youtube-watch'
      route.fulfill({ contentType: 'text/html', body: fixtureHtml(name) })
    })

    // The home feed (Story 9.2 dashboard surface): serve the local home snapshot
    // for the bare origin URL — same deterministic-bytes / real-URL trick as
    // /watch. Only the exact root path is routed (with or without a query), so
    // /watch and any future page routes stay unaffected.
    await context.route('https://www.youtube.com/', (route) => {
      route.fulfill({ contentType: 'text/html', body: fixtureHtml('youtube-home') })
    })
    await context.route('https://www.youtube.com/?**', (route) => {
      route.fulfill({ contentType: 'text/html', body: fixtureHtml('youtube-home') })
    })

    // The review player relay (Epic 12, DD-27). A page on https://www.youtube.com cannot
    // frame the http fake backend — mixed content is blocked before the request is made —
    // so the e2e build points the relay at an https host that does not exist and we
    // fulfil it here from the fake backend's own relay routes. That keeps the harness
    // honest: the relay is still a SEPARATE origin from both youtube.com and the
    // extension, which is the whole reason the relay exists (A-21).
    await context.route('https://relay.sayagain.test/review-player.*', async (route) => {
      const path = new URL(route.request().url()).pathname
      // Wrapped because the review card can request the relay exactly as a test ends:
      // the API response is then disposed with the context and the handler would throw
      // INTO the finishing test. A late relay request is never what a spec is asserting,
      // so failing it quietly is correct.
      try {
        const upstream = await context.request.get(`${FAKE_BACKEND}${path}`)
        const status = upstream.status()
        const body = upstream.ok() ? await upstream.text() : 'not available'
        await route.fulfill({
          status,
          contentType: path.endsWith('.js') ? 'application/javascript' : 'text/html',
          body,
        })
      } catch {
        await route.abort().catch(() => {})
      }
    })

    await use(context)

    // Close every page BEFORE the context. Each page's renderer dies with it, and with the
    // renderer go the timers the local snapshots leave running — chiefly the landing watcher a
    // deck jump arms, which polls every 50 ms for five minutes and can never reach its exit
    // condition here, because a snapshot's <video> never gains metadata (DW-89).
    //
    // BE PRECISE ABOUT WHAT THIS DOES AND DOES NOT BUY, because the obvious claim is wrong and
    // was measured to be wrong on this branch. It does NOT remove
    // `Tearing down "context" exceeded the test timeout of 30000ms`. Measured, 2026-08-10, on
    // `ad-quiescence.spec.ts:43` run on its own: every page closed in 17 ms and `context.close()`
    // then took 30.6 s regardless — and the control, with this line removed so the pages were
    // left open on purpose, closed the context in 30.7 s, i.e. the same. Whatever holds the
    // context open at teardown is therefore NOT a page timer; it survives the pages. DW-89 keeps
    // that half, and nothing here should be read as having closed it.
    //
    // What it is still worth: it makes the pages' own teardown deterministic and cheap instead of
    // leaving it to whatever order the context tears down in, which is the part a harness can
    // honestly own. Giving `land-on-moment.ts` a real exit is a change to the navigation path and
    // would need the live-YouTube suite to clear it — out of a harness change's reach either way.
    //
    // Failures are swallowed on purpose: a page that has already gone (crashed, or closed by its
    // own spec) must not turn a passing test red during teardown.
    await Promise.all(context.pages().map((page) => page.close({ runBeforeUnload: false }).catch(() => {})))
    await context.close()
  },

  extensionId: async ({ context }, use) => {
    // MV3: the extension id is the host segment of the service-worker URL.
    let [serviceWorker] = context.serviceWorkers()
    if (!serviceWorker) serviceWorker = await context.waitForEvent('serviceworker')
    await use(serviceWorker.url().split('/')[2])
  },

  openWatch: async ({ context, extensionId }, use) => {
    // Depending on extensionId guarantees the MV3 service worker has started
    // before we navigate, so the content script is registered and ready.
    void extensionId
    await use(async (fixture?: string, videoId = 'SMOKE_TEST') => {
      const params = new URLSearchParams({ v: videoId })
      if (fixture) params.set('fixture', fixture)
      const page = await context.newPage()
      await page.goto(`https://www.youtube.com/watch?${params.toString()}`)
      return page
    })
  },

  // Open the YouTube home feed (served from the youtube-home snapshot) — the
  // dashboard surface mounts here (Story 9.2). Mirrors openWatch.
  openHome: async ({ context, extensionId }, use) => {
    void extensionId
    await use(async () => {
      const page = await context.newPage()
      await page.goto('https://www.youtube.com/')
      return page
    })
  },
})

export const expect = test.expect
export { WATCH_URL, EXTENSION_PATH }
