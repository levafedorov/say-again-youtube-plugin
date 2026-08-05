#!/usr/bin/env node
// Firefox smoke run — "is the Firefox add-on alive at all?", answered by a machine.
//
//   pnpm --filter @say-again/extension e2e:firefox     # headless, seconds
//   HEADED=1 pnpm --filter @say-again/extension e2e:firefox
//
// It loads `.output/firefox-mv3` into a real Firefox, opens a youtube.com/watch URL
// served from the same local snapshot the Chromium suite uses, and asserts the extension
// installed, injected, mounted, rendered, and reached its own background event page.
// Nothing is seeded and no backend is involved — see
// `harness.mjs` for why seeding is impossible here, and `../COVERAGE.md` for what that
// means for coverage.
//
// EXIT CODES, and the middle one is the point:
//   0 — every check passed.
//   1 — a check FAILED: Firefox ran the add-on and the add-on did not do its job.
//   2 — the run COULD NOT DECIDE, because the evidence was not there to look at (no
//       Firefox build, a stale one, an incomplete one, or Playwright's Firefox never
//       downloaded). This is
//       deliberately not 0: a green exit from a run that checked nothing is the failure
//       mode `DW-89` documents — it teaches people to re-run instead of read.
import {
  BUILD_COMMAND,
  FIREFOX_INSTALL_COMMAND,
  EXTENSION_PATH,
  WATCH_URL,
  describeArtifact,
  launchFirefox,
  manifestWarnings,
  openSnapshot,
  unloadableReasons,
} from './harness.mjs'

const MOUNT_TIMEOUT_MS = 15_000
// The degraded banner is armed behind a ~4 s settle grace (DD-20), so it needs more room.
const RENDER_TIMEOUT_MS = 20_000

const rule = '─'.repeat(78)
const secs = (ms) => `${(ms / 1000).toFixed(1)}s`

// ── the checks ───────────────────────────────────────────────────────────────
//
// Each one owns the message a human reads when IT is the thing that broke: what did not
// happen, what that rules in and out, and what to look at next — never a bare timeout.

const checks = [
  {
    name: 'the user opens a YouTube watch page → SayAgain mounts on it',
    what: `<say-again-ui> attached within ${MOUNT_TIMEOUT_MS / 1000}s`,
    async run({ page }) {
      // A bare "Timeout 15000ms exceeded" is the thing C3 exists to prevent, so the
      // timeout is caught and turned into a description of what IS on the page instead.
      try {
        await page.locator('say-again-ui').waitFor({ state: 'attached', timeout: MOUNT_TIMEOUT_MS })
      } catch {
        const seen = await page.evaluate(() => ({
          title: document.title,
          elements: document.querySelectorAll('*').length,
          custom: [...new Set([...document.querySelectorAll('*')].map((el) => el.tagName.toLowerCase()))]
            .filter((tag) => tag.includes('-'))
            .slice(0, 6),
        }))
        throw new Error(
          `no <say-again-ui> element ever appeared. The page itself is fine — "${seen.title}", ` +
            `${seen.elements} elements — and the custom elements on it are: ` +
            `${seen.custom.join(', ') || 'none at all'}`,
        )
      }
      return 'the shadow host is on the page'
    },
    failureMeans: [
      'Firefox started and installed the add-on, and the snapshot page rendered, but nothing',
      'of ours appeared on it. So the break is between "installed" and "mounted": the content',
      'script did not run, or it threw before mounting the Vue app.',
    ],
    whatToCheck: [
      `\`pnpm --filter @say-again/extension lint:firefox\` — AMO's own validator on the same folder`,
      `\`.output/firefox-mv3/manifest.json\`: content_scripts[].matches must still cover *://*.youtube.com/*`,
      `\`.output/firefox-mv3/content-scripts/content.js\` must exist and be non-empty`,
      'the console lines printed below — a content script that threw on load says so there, with',
      '  the moz-extension file and line, which is usually the whole answer',
    ],
  },
  {
    name: 'the mounted UI carries the real compiled bundle, not an empty host',
    what: 'the app stylesheet is inside the shadow root',
    async run({ page }) {
      const seen = await page.evaluate(() => {
        const host = document.querySelector('say-again-ui')
        if (!host) return { host: false }
        if (!host.shadowRoot) return { host: true, shadow: false }
        const styles = [...host.shadowRoot.querySelectorAll('style')]
        return {
          host: true,
          shadow: true,
          styleNodes: styles.length,
          styleChars: styles.reduce((n, s) => n + s.textContent.length, 0),
          children: [...host.shadowRoot.children].map((el) => el.tagName.toLowerCase()),
        }
      })
      if (!seen.shadow) throw new Error(`the host has no open shadow root (saw ${JSON.stringify(seen)})`)
      if (!(seen.styleChars > 500)) {
        throw new Error(
          `the shadow root holds ${seen.styleNodes} <style> node(s) totalling ${seen.styleChars} characters — ` +
            `far too little to be the compiled app CSS (children: ${seen.children.join(', ') || 'none'})`,
        )
      }
      return `${seen.styleChars} characters of compiled CSS in ${seen.styleNodes} <style> node(s)`
    },
    failureMeans: [
      'The host element is on the page but the built bundle did not furnish it. A host with no',
      'styles is what an unstyled, half-mounted UI looks like to a user: controls with no shape.',
      'It is also upstream of a known weak point: `use-control-bar-host.ts` builds the player-bar',
      'controls by COPYING these same <style> nodes, and when the copy comes back empty it retries',
      'on every animation frame, forever, with no signal. Empty here means that loop, in the product.',
    ],
    whatToCheck: [
      '`.output/firefox-mv3/content-scripts/content.css` — does the build emit it at all?',
      'whether WXT still injects a real <style> node (it does via @webext-core/isolated-element;',
      '  a switch to adoptedStyleSheets would move the CSS somewhere this probe cannot see it,',
      '  in which case the probe is what needs fixing, not the product)',
    ],
  },
  {
    name: 'the page has no player → the user sees SayAgain say so, on Firefox as on Chrome',
    what: `"Subtitles not detected." visible within ${RENDER_TIMEOUT_MS / 1000}s`,
    async run({ page }) {
      try {
        await page.getByText('Subtitles not detected.').waitFor({ state: 'visible', timeout: RENDER_TIMEOUT_MS })
      } catch {
        // Say what the UI DID render. "Nothing" and "something else" are different bugs.
        const rendered = await page.evaluate(() => {
          const root = document.querySelector('say-again-ui')?.shadowRoot
          return (root?.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 200)
        })
        throw new Error(
          `the banner never became visible. What the mounted UI shows instead: ` +
            `${rendered ? `"${rendered}"` : 'no text at all — it mounted and rendered nothing'}`,
        )
      }
      return 'the degraded-state banner rendered'
    },
    failureMeans: [
      'The app mounted and then rendered nothing a user can read. Mounting is a smaller claim',
      'than working: this check is the one that proves Vue rendered, the settle timer fired and',
      'the player adapter reached a verdict — the same assertion `smoke.spec.ts` makes on Chromium,',
      'so a red here with a green there is a genuine engine difference and not a flaky snapshot.',
    ],
    whatToCheck: [
      '`pnpm --filter @say-again/extension e2e` — does the SAME assertion still pass on Chromium?',
      '  green there and red here narrows it to Gecko; red in both means the product changed.',
      'the mount-settle grace (DD-20, `settle.spec.ts`): a slower engine could simply need longer',
      '  than this check allows, which is a timeout to widen, not a bug to file',
    ],
  },
  {
    // ADDED BY THE ITEM-C REVIEW, 2026-08-05, because without it this run was green with a
    // background event page that threw on its first line — measured, by replacing
    // background.js with a bare `throw` and watching all three checks above pass. That is
    // DW-86's collapse exactly (no sync, no translation, no auth), it is the single most
    // Firefox-specific way this product can break, and "is the add-on alive?" cannot mean
    // a run that sleeps through it.
    //
    // The evidence is an ABSENCE, and that is worth being explicit about rather than
    // quiet: the content script's first act on mount is to hydrate settings and pull the
    // auth session (`content/App.vue:1287,1291`), both of which go through the background.
    // With the background dead they reject and log; with it alive they say nothing. So the
    // assertion is "our code logged no error", and it depends on those two `console.error`
    // calls keeping a `[SayAgain]` prefix. Measured timing, so the check needs no grace of
    // its own: the two lines arrive 0.6–1.1 s in, while check 3 above does not return
    // before ~4 s.
    name: 'the mounted UI reaches the background event page → settings and session load',
    what: 'no error of ours on the page console',
    async run({ noise }) {
      const ours = noise.filter((line) => line.startsWith('console.error') && line.includes('[SayAgain]'))
      if (ours.length > 0) {
        throw new Error(
          `the content script logged ${ours.length} error(s) of its own: ` +
            ours.map((line) => `"${line.replace(/^console\.error: /, '').slice(0, 90)}"`).join(' | '),
        )
      }
      return "the content script's calls into the background all answered"
    },
    failureMeans: [
      'The UI is on the page and rendering, and the background event page behind it is not',
      'answering. On Firefox that is the whole of DW-86: the background is where sync,',
      'translation, sign-in and the toolbar switch live, so a user would see the strip appear',
      'and then find that nothing saves, nothing translates and sign-in never completes —',
      'with no error anywhere they would think to look.',
      'It also fires for any other error our own code logs, which is a wider net on purpose.',
    ],
    whatToCheck: [
      '`.output/firefox-mv3/background.js` — does it throw at module scope? A Firefox event',
      '  page has a `window` and no `ServiceWorkerGlobalScope`, so anything reaching for the',
      '  Chrome shapes dies on the first line and takes every listener with it',
      'the console lines printed below — they name the moz-extension file and line',
      '`pnpm --filter @say-again/extension e2e` — the same startup path on Chromium; green',
      '  there and red here is a genuine engine difference',
    ],
  },
]

// ── refusing to run, loudly ──────────────────────────────────────────────────

function refuse(reason, fix) {
  console.error(`${rule}\nCANNOT RUN — this is not a pass and not a failure, it is no evidence.\n`)
  console.error(`  Why: ${reason}.\n`)
  console.error('  Run this first, then run the smoke again:')
  for (const command of fix) console.error(`      ${command}`)
  console.error(`\n${rule}`)
  process.exit(2)
}

// ── the run ──────────────────────────────────────────────────────────────────

const artifact = describeArtifact()
if (!artifact.ok) refuse(artifact.reason, artifact.fix)

console.log('Firefox smoke — the BUILT add-on in a real Firefox, against a local YouTube snapshot.')
console.log(`  add-on : ${EXTENSION_PATH}`)
console.log(`           built ${artifact.builtAt.toISOString()}, id ${artifact.manifest.browser_specific_settings?.gecko?.id ?? '(none)'}`)
console.log(`  page   : ${WATCH_URL} (served from e2e/pages/youtube-watch.html)`)

// Pre-flight: the ways the BUILT manifest can be one this project does not ship. Checked
// before a browser starts, because the same breakage discovered inside the remote
// debugging protocol arrives as a wrapped RDP message with the cause buried in it.
// Warnings first — they are printed and then stepped over, never a verdict.
for (const warning of manifestWarnings(artifact.manifest)) console.log(`  WARN   : ${warning}`)

const unloadable = unloadableReasons(artifact.manifest)
if (unloadable.length > 0) {
  console.error(`\n${rule}`)
  // NOT "Firefox would refuse it" — measured false for every one of these (an MV2 add-on,
  // a Chrome-shaped background key and a manifest with no content script all install
  // fine). What is true is narrower: the artifact is not the one this project ships.
  console.error('FAILED — the built add-on is not the one this project ships, so running it would\nprove nothing about the product. No browser was started.\n')
  for (const problem of unloadable) console.error(`  - ${problem}\n`)
  console.error('  What to check, in this order:')
  console.error("      `pnpm --filter @say-again/extension lint:firefox` — AMO's own validator on this folder")
  console.error('      `wxt.config.ts` — the `manifestVersion: 3` pin and the browser_specific_settings branch (DD-33)')
  console.error(`      rebuild: ${BUILD_COMMAND}`)
  console.error(`${rule}`)
  process.exit(1)
}

let harness
try {
  harness = await launchFirefox({ headed: Boolean(process.env.HEADED) })
} catch (error) {
  if (error.stage === 'browser-missing') {
    refuse(
      "Playwright's Firefox is not downloaded on this machine (only Chromium is installed by default)",
      [FIREFOX_INSTALL_COMMAND],
    )
  }
  // Two different animals, and they get two different verdicts. A refused add-on is a
  // FAILURE of the thing under test; a browser that would not start at all is an
  // environment that produced no evidence, which is the `2` case.
  const refused = error.stage === 'install'
  console.error(`\n${rule}`)
  console.error(
    refused
      ? 'FAILED — Firefox started and then REFUSED the add-on.\n'
      : 'CANNOT RUN — Firefox itself would not start, so nothing about the add-on was tested.\n',
  )
  console.error(`  Stage        : ${refused ? 'installTemporaryAddon, over the remote debugging protocol' : 'browser launch'}`)
  console.error(`  Debugger port: ${error.port ?? '(never got that far)'}`)
  console.error(`  Firefox said : ${String(error.message).split('\n').slice(0, 4).join('\n                 ')}\n`)
  console.error('  What to check, in this order:')
  if (refused) {
    console.error("      `pnpm --filter @say-again/extension lint:firefox` — AMO's own validator on this folder;")
    console.error('        a manifest Firefox will not take is the usual cause, and the three shapes this')
    console.error('        harness checks before launching have already been ruled out above')
    console.error('      if the manifest is sound, suspect `playwright-webextext` against a newer Playwright')
    console.error('        or Firefox — it is a pinned 0.0.x wrapper and `e2e/firefox/README.md` says what to')
    console.error('        do about that (vendor its two steps; they are small)')
  } else {
    console.error('      is another Firefox mid-download, or is the machine out of temp space?')
    console.error(`      re-download the browser: ${FIREFOX_INSTALL_COMMAND}`)
  }
  console.error(`      rebuild the add-on: ${BUILD_COMMAND}`)
  console.error(`${rule}`)
  process.exit(refused ? 1 : 2)
}

console.log(`  browser: ${harness.version} (debugger port ${harness.port}, ${process.env.HEADED ? 'headed' : 'headless'})\n`)

// Everything from here on runs inside a `finally` that closes the browser and deletes the
// temp profile. Without it, any unexpected throw between the launch and the summary — a
// navigation that times out, a Playwright API that changed under us — leaves a running
// Firefox and a ~20 MB profile directory behind, and does it while printing a stack trace
// instead of a verdict.
const results = []
let noise = []
try {
  const opened = await openSnapshot(harness.context)
  const page = opened.page
  noise = opened.noise

  // A page probe BEFORE the checks, so a snapshot that never loaded is never reported as
  // an add-on that never mounted. They have nothing in common but the symptom.
  const pageLoaded = await page
    .locator('#page')
    .waitFor({ state: 'attached', timeout: 10_000 })
    .then(() => true)
    .catch(() => false)

  if (!pageLoaded) {
    console.error(`${rule}\nCANNOT RUN — the YouTube snapshot itself never rendered, so nothing about the add-on\nwas ever put to the test.\n`)
    console.error('  The route interception serves e2e/pages/youtube-watch.html for any')
    console.error('  https://www.youtube.com/watch** navigation. Its marker (#page) is not on the page,')
    console.error('  which means the route did not fulfil — a harness fault, not an add-on fault.\n')
    console.error(`  Page URL   : ${page.url()}`)
    console.error(`  Page title : ${await page.title().catch(() => '(unreadable)')}`)
    console.error(`\n${rule}`)
    await harness.close()
    process.exit(2)
  }

  for (const check of checks) {
    const started = Date.now()
    try {
      const detail = await check.run({ page, noise })
      results.push({ check, status: 'pass', detail, ms: Date.now() - started })
      console.log(`  OK   ${check.name}`)
      console.log(`       ${detail}  (${secs(Date.now() - started)})`)
    } catch (error) {
      const detail = String(error?.message ?? error).split('\n')[0]
      results.push({ check, status: 'fail', detail, ms: Date.now() - started })
      console.log(`  FAIL ${check.name}`)
      console.log(`       ${detail}  (${secs(Date.now() - started)})`)
      // The later checks build on this one, so stop: cascading failures describe one break
      // several times and bury the first, which is the only one that says anything.
      break
    }
  }
} finally {
  await harness.close()
}

const failed = results.filter((r) => r.status === 'fail')
const total = results.reduce((n, r) => n + r.ms, 0)

console.log(`\n${rule}`)
console.log(`${results.filter((r) => r.status === 'pass').length} passed, ${failed.length} failed, ${checks.length - results.length} not reached  (${secs(total)})`)

for (const { check, detail } of failed) {
  console.log(`\nFAILED: ${check.name}`)
  console.log(`  Expected : ${check.what}`)
  console.log(`  Observed : ${detail}`)
  console.log('\n  What that means:')
  for (const line of check.failureMeans) console.log(`    ${line}`)
  console.log('\n  What to check, in this order:')
  for (const line of check.whatToCheck) console.log(`    - ${line}`)
  console.log('\n  Everything the browser said (measured: on Firefox a content script\'s own console')
  console.log('  output and its uncaught errors DO land here, naming the moz-extension file and line):')
  if (noise.length === 0) console.log('    (nothing)')
  for (const line of noise.slice(-15)) console.log(`    ${line}`)
  console.log('\n  Watch it happen:')
  console.log('    HEADED=1 pnpm --filter @say-again/extension e2e:firefox')
}
console.log(rule)

process.exit(failed.length ? 1 : 0)
