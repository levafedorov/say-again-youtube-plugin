// The FIREFOX smoke harness: the built Firefox add-on, in a real Firefox, against the
// same local YouTube snapshots the Chromium suite uses.
//
// WHAT THIS IS FOR. It answers one question mechanically — "is the Firefox add-on alive
// at all?" — and it answers it in seconds, headless, with nobody clicking. It is not a
// port of the Chromium suite and it cannot become one without a piece that does not
// exist yet; see "WHY THERE IS NO SEEDING" below and `e2e/COVERAGE.md`.
//
// HOW THE ADD-ON GETS IN. Playwright cannot load a Firefox extension the way it loads a
// Chromium one (`--load-extension` is a Chromium flag). Firefox's own route is the remote
// debugging protocol: start the browser with `--start-debugger-server <port>`, connect,
// and call `installTemporaryAddon`. `playwright-webextext` is a thin wrapper around
// exactly those two steps, which is the whole reason it was chosen — see the dependency
// note at the bottom of this file, and `README.md` next door.
//
// WHY THERE IS NO SEEDING, AND WHY THAT BOUNDS THIS FILE. Every state-seeding helper in
// the Chromium suite (`seedCards`, `seedSettings`, `seedSignedIn`, `storageSet`) reaches
// `chrome.storage.local` through the MV3 service worker. On Firefox MV3, measured
// 2026-08-05 with Playwright 1.61.1 / Firefox 151: `context.serviceWorkers()` is empty,
// `context.backgroundPages()` is empty, and Playwright cannot navigate a page to a
// top-level `moz-extension://` URL at all (every `waitUntil` times out, while a `fetch()`
// of the same origin from a normal page answers 200). So there is no reachable context in
// which to run `browser.storage.local.set`, and nothing here may depend on seeded state.
// Adding a test that needs it means building the bridge first — it is on the batch's
// deferred list with its two candidate shapes.
//
// The five packaging facts below were paid for once by the feasibility spike and are
// recorded so nobody pays again:
//   1. `tslib` is a devDependency of playwright-webextext but is required at RUNTIME, so
//      it is a direct devDependency of this package.
//   2. its `index.js` eagerly requires `fixtures.js`, which imports `@playwright/test` —
//      "optional" peer or not, it must be installed.
//   3. `launchPersistentContext('')` throws `ENOENT: mkdir ''`. Firefox needs a real
//      profile directory, so we make a temp one and delete it after.
//   4. a forward-slash extension path throws `NS_ERROR_FILE_UNRECOGNIZED_PATH` on
//      Windows. `path.resolve` gives the native form; do not "normalise" it to slashes.
//   5. the debugger port: 0.0.5 picks a free one itself, but we pass an explicit one so
//      the number can appear in a failure report and two runs can never collide.
import { firefox } from '@playwright/test'
import { withExtension } from 'playwright-webextext'
import net from 'node:net'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const PACKAGE_ROOT = path.resolve(HERE, '../..')
const REPO_ROOT = path.resolve(PACKAGE_ROOT, '../..')

// Trap 4: native path, not a POSIX one. `path.resolve` already gives it on both platforms.
export const EXTENSION_PATH = path.resolve(PACKAGE_ROOT, '.output/firefox-mv3')
export const PAGES_DIR = path.resolve(HERE, '../pages')

// The PRODUCTION Firefox build, not the `--mode e2e` one, and that is deliberate. This
// smoke run talks to no backend — it asserts the add-on installs, injects and mounts — so
// the fake backend buys it nothing, while pointing at the same artifact `lint:firefox`
// validates and `zip:firefox` ships means the thing proven alive is the thing shipped.
export const BUILD_COMMAND = 'pnpm --filter @say-again/extension build:firefox'
export const SHARED_BUILD_COMMAND = 'pnpm --filter @say-again/shared build'
export const FIREFOX_INSTALL_COMMAND = 'pnpm --filter @say-again/extension exec playwright install firefox'

/** The content script only injects on youtube.com, so the URL must stay youtube.com. */
export const WATCH_URL = 'https://www.youtube.com/watch?v=SMOKE_TEST'

// ── the artifact guard ───────────────────────────────────────────────────────
//
// A build folder that merely EXISTS proves nothing about the code under test: an add-on
// built before a change reports the world as it was. In the lucky case that fails and
// teaches people to re-run rather than read (`DW-89`); in the unlucky case it PASSES,
// which is worse, because a pass from a stale folder is a lie. So the condition is
// currency, not existence — the same rule `src/build-targets.acceptance.test.ts` and
// `scripts/build-release.mjs` already apply to their artifacts.
//
// One thing it deliberately does NOT watch: `node_modules`. A dependency bump can leave a
// build stale without any tracked source changing. Watching a lockfile would refuse runs
// after every unrelated install, which trains people to ignore the refusal — the exact
// failure this guard exists to avoid.
const SOURCE_ROOTS = [
  path.join(PACKAGE_ROOT, 'src'),
  path.join(PACKAGE_ROOT, 'wxt.config.ts'),
  path.join(PACKAGE_ROOT, 'package.json'),
  // `@say-again/shared` is consumed as compiled dist, so an extension built before it
  // links yesterday's shared without complaining. Same reason CI builds shared first.
  path.join(REPO_ROOT, 'packages/shared/dist'),
]

function newestFile(target) {
  if (!fs.existsSync(target)) return null
  const stat = fs.statSync(target)
  if (!stat.isDirectory()) return { path: target, mtimeMs: stat.mtimeMs }
  let newest = null
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    const found = newestFile(path.join(target, entry.name))
    if (found && (!newest || found.mtimeMs > newest.mtimeMs)) newest = found
  }
  return newest
}

/**
 * `{ ok: true, builtAt }` when the folder is usable evidence; otherwise `{ ok: false,
 * reason, fix }` saying which of the two problems it is and the one command that fixes it.
 * Deliberately NOT a silent skip: this runner's whole output is the evidence, so a green
 * exit with nothing run would be indistinguishable from a passing run.
 */
export function describeArtifact() {
  const manifest = path.join(EXTENSION_PATH, 'manifest.json')
  if (!fs.existsSync(manifest)) {
    return {
      ok: false,
      reason: `there is no Firefox build at ${EXTENSION_PATH} (no manifest.json), so there is nothing to load`,
      fix: [SHARED_BUILD_COMMAND, BUILD_COMMAND],
    }
  }

  const built = newestFile(EXTENSION_PATH)
  const sources = SOURCE_ROOTS.map(newestFile).filter(Boolean)
  const newestSource = sources.reduce((a, b) => (b.mtimeMs > a.mtimeMs ? b : a), sources[0])

  if (newestSource && built && newestSource.mtimeMs > built.mtimeMs) {
    const rel = path.relative(REPO_ROOT, newestSource.path)
    return {
      ok: false,
      reason:
        `the Firefox build is OLDER than the code it is built from — \`${rel}\` changed after it ` +
        `(${new Date(newestSource.mtimeMs).toISOString()} vs the build's ${new Date(built.mtimeMs).toISOString()}). ` +
        `Whatever this run reported would describe the add-on as it was, not as it is`,
      fix: [BUILD_COMMAND],
    }
  }

  // A manifest that is not valid JSON is a broken build, not a failing add-on, and it must
  // not surface as a stack trace out of the guard whose job is to explain such things.
  let raw
  try {
    raw = JSON.parse(fs.readFileSync(manifest, 'utf8'))
  } catch (error) {
    return {
      ok: false,
      reason: `${manifest} is not valid JSON (${String(error.message).split('\n')[0]}), so the build is damaged — Firefox would refuse it before any check ran`,
      fix: [BUILD_COMMAND],
    }
  }
  return { ok: true, builtAt: new Date(built.mtimeMs), manifest: raw }
}

/**
 * The reasons this built manifest could never be installed by any Firefox — checked
 * BEFORE a browser is started, and each one phrased as what is wrong rather than as what
 * failed.
 *
 * Why pre-flight rather than let the install fail: `installTemporaryAddon` answers a
 * refusal over the remote debugging protocol, and playwright-webextext surfaces it as a
 * wrapped RDP message with the browser already running and its profile locked. That is a
 * true report of a symptom and a poor report of a cause. These four conditions cover the
 * ways this project's own build can go wrong, and naming them costs a file read.
 */
export function unloadableReasons(manifest) {
  const problems = []

  if (manifest.manifest_version !== 3) {
    problems.push(
      `manifest_version is ${JSON.stringify(manifest.manifest_version)}. The Firefox target is pinned to 3 ` +
        `in wxt.config.ts (DD-33) — anything else is a build that no Firefox will install.`,
    )
  }

  const background = manifest.background ?? {}
  if (!Array.isArray(background.scripts) || background.scripts.length === 0) {
    problems.push(
      `background is ${JSON.stringify(background)}. Firefox MV3 needs an event page — ` +
        `\`background: { scripts: [...] }\` — and a \`service_worker\` key here is the Chrome shape, ` +
        `which installs and then does nothing at all: no sync, no translation, no auth.`,
    )
  }

  if (!manifest.browser_specific_settings?.gecko?.id) {
    problems.push(
      'browser_specific_settings.gecko.id is missing. Without an add-on id the harness cannot grant ' +
        'the content script its host origins before launch, so nothing would mount even if it installed.',
    )
  }

  const matchesYouTube = (manifest.content_scripts ?? []).some((script) =>
    (script.matches ?? []).some((pattern) => pattern.includes('youtube.com')),
  )
  if (!matchesYouTube) {
    problems.push(
      'no content script matches youtube.com. This run opens a youtube.com/watch URL, so nothing of ' +
        'ours can ever inject on it — the add-on would install and stay invisible.',
    )
  }

  return problems
}

// ── launching ────────────────────────────────────────────────────────────────

function findFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolve(port))
    })
  })
}

/**
 * A real Firefox with the built add-on installed over the remote debugging protocol, and
 * the YouTube snapshot route already wired.
 *
 * Throws a `FirefoxHarnessError` carrying `stage` — 'launch' when the browser itself
 * could not start (usually: Firefox was never downloaded), 'install' when Firefox started
 * but refused the add-on. The two have completely different fixes, so the runner must be
 * able to tell them apart without reading a stack trace.
 */
export async function launchFirefox({ headed = false } = {}) {
  const port = await findFreePort()
  // Trap 3: a real directory, not ''.
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sayagain-firefox-e2e-'))
  const launcher = withExtension(firefox, EXTENSION_PATH)

  let context
  try {
    context = await launcher.launchPersistentContext(profileDir, {
      headless: !headed,
      // Trap 5: an explicit port, so it appears in diagnostics and two runs cannot collide.
      args: ['--start-debugger-server', String(port)],
      firefoxUserPrefs: {
        // Headed runs are watched by a human; the snapshots carry <video> elements.
        'media.volume_scale': '0.0',
      },
    })
  } catch (error) {
    const message = String(error?.message ?? error)
    const missingBrowser = /Executable doesn't exist|playwright install/i.test(message)
    const installFailed = /installTemporaryAddon|Remote Firefox|addonsActor|ECONNREFUSED/i.test(message)
    // Best-effort only, and swallowed on purpose. When the add-on install is what failed,
    // Firefox is still running and still holds this profile, so the delete answers EPERM —
    // and an EPERM from the cleanup replacing the real reason on screen is exactly the kind
    // of anonymous failure this harness exists to avoid. (Playwright kills the browser it
    // launched when this process exits, so nothing is leaked by not deleting now.)
    try {
      fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 })
    } catch {
      /* the real error below is the one worth reporting */
    }
    throw new FirefoxHarnessError(missingBrowser ? 'browser-missing' : installFailed ? 'install' : 'launch', message, {
      port,
    })
  }

  // Same trick as the Chromium harness: the URL is really youtube.com (so the content
  // script's `*://*.youtube.com/*` match applies) and the BYTES are our deterministic
  // snapshot. No live YouTube is ever contacted.
  await context.route('https://www.youtube.com/watch**', (route) => {
    const name = new URL(route.request().url()).searchParams.get('fixture') ?? 'youtube-watch'
    if (!/^[a-z0-9-]+$/.test(name)) return route.abort()
    route.fulfill({ contentType: 'text/html', body: fs.readFileSync(path.join(PAGES_DIR, `${name}.html`), 'utf8') })
  })

  const version = context.browser()?.version() ?? firefox.name()

  return {
    context,
    port,
    version,
    async close() {
      await context.close().catch(() => {})
      fs.rmSync(profileDir, { recursive: true, force: true })
    },
  }
}

export class FirefoxHarnessError extends Error {
  constructor(stage, message, extra = {}) {
    super(message)
    this.name = 'FirefoxHarnessError'
    this.stage = stage
    Object.assign(this, extra)
  }
}

/**
 * Open a snapshot page and collect everything a failure report might need: console lines
 * and uncaught errors.
 *
 * MEASURED, because it decides how much a failure report can say (Firefox 151, Playwright
 * 1.61.1, 2026-08-05): a content script's output DOES arrive on this listener, both its
 * ordinary `console.log` and its uncaught errors — the latter naming the
 * `moz-extension://…/content-scripts/content.js` file and line. So on a Firefox mount
 * failure this list is usually the whole answer, not a formality.
 */
export async function openSnapshot(context, fixture = 'youtube-watch') {
  const page = await context.newPage()
  const noise = []
  page.on('console', (msg) => noise.push(`console.${msg.type()}: ${msg.text()}`))
  page.on('pageerror', (err) => noise.push(`pageerror: ${String(err.message).split('\n')[0]}`))
  const params = new URLSearchParams({ v: 'SMOKE_TEST' })
  if (fixture !== 'youtube-watch') params.set('fixture', fixture)
  await page.goto(`https://www.youtube.com/watch?${params.toString()}`, { waitUntil: 'domcontentloaded' })
  return { page, noise }
}

// ── the dependency, and what to do if it goes stale ──────────────────────────
//
// `playwright-webextext` is pinned EXACTLY (`0.0.5`, no caret) in package.json, on
// purpose. Known risks, so the next person is not surprised by them:
//   - a single maintainer, still on a `0.0.x` version line; 0.0.5 was published 2026-04-06;
//   - roughly 9,470 downloads a week — used, but not so widely that a break would be
//     noticed for us;
//   - about 400 lines of code in total.
// The mitigation is that it is small and boring: it starts Firefox with
// `--start-debugger-server`, speaks Mozilla's remote debugging protocol (a vendored copy
// of web-ext 7.1.1's client), and calls `installTemporaryAddon` with the folder path.
// That is the whole of it. If the package is abandoned or breaks against a future
// Playwright, VENDORING those two steps into this folder is a day's work, not a project —
// and `node_modules/playwright-webextext/dist/firefox_{browser,remote,rdpclient}.js` is
// the reference implementation to copy from. Do that rather than dropping Firefox
// coverage.
