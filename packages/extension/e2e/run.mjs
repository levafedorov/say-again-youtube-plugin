#!/usr/bin/env node
// The ONE way to start the snapshot e2e suite.
//
//   node e2e/run.mjs            # run the tests against an existing --mode e2e build
//   node e2e/run.mjs --build    # build --mode e2e first, then run
//   node e2e/run.mjs -- --grep foo   # everything after `--` goes to Playwright
//
// Both package scripts (`e2e`, `e2e:build`) come through here, and Playwright's own
// config refuses to run without the environment this file sets. That is what makes the
// occupancy rule an enforcement boundary rather than a convention (dd.md DD-37): the
// port, the lock and the backend origin are decided in one place instead of being
// honoured by whoever remembers to.
//
// Exit codes, and they are the point:
//   0  the suite passed
//   1  the suite failed (or the build did) — a real result about the product
//   2  BUSY: another run holds this worktree's lock. Named: pid, age, cwd.
//   3  the worktree's port is occupied but NO live run holds the lock — a stray or an
//      orphan from a dead session. Named: the port, and how to find its owner.
//
// It never slides to another port when 3 happens. Sliding past an orphan is precisely
// how that condition stayed invisible long enough to cost hours: the orphan kept
// resetting a live run's fake backend and the failures read as product breakage.

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { acquire, E2eBusyError, e2ePort, E2E_OUT_DIR, LOCK_PATH } from './occupancy.mjs'

const E2E_DIR = path.dirname(fileURLToPath(import.meta.url))
const PACKAGE_DIR = path.resolve(E2E_DIR, '..')
const CONFIG = path.join(E2E_DIR, 'playwright.config.ts')

const EXIT_OK = 0
const EXIT_SUITE_FAILED = 1
const EXIT_BUSY = 2
const EXIT_PORT_OCCUPIED = 3

// The two tools are addressed by their real entry files rather than by the `.bin`
// shims, which buys two things: this file works when it was NOT launched through pnpm
// (the unit tests and a debugging session both reach it as plain `node e2e/run.mjs`,
// with no `.bin` on PATH), and the children are spawned WITHOUT a shell — so a repo
// checked out under a path containing a space, or a `--grep "two words"` argument,
// cannot be torn in half by shell word-splitting.
//
// Addressed by PATH and not by `require.resolve`, deliberately: `wxt`'s package.json
// declares an `exports` map that does not list its own bin, so resolving it the
// polite way throws `ERR_PACKAGE_PATH_NOT_EXPORTED`.
const WXT_CLI = toolPath('wxt/bin/wxt.mjs')
const PLAYWRIGHT_CLI = toolPath('@playwright/test/cli.js')

function toolPath(relative) {
  const resolved = path.join(PACKAGE_DIR, 'node_modules', ...relative.split('/'))
  if (!fs.existsSync(resolved)) {
    throw new Error(
      `e2e: cannot find ${relative} at ${resolved} — run \`pnpm install\` in this worktree first.`,
    )
  }
  return resolved
}

async function main() {
  // `--build` is the only flag this launcher owns; everything else is Playwright's,
  // with or without a `--` in front. Both spellings are accepted on purpose: pnpm eats
  // the first `--` on the way through (`pnpm … e2e -- --grep x` arrives here as
  // `--grep x`), and a `--` typed anyway must not become an argument.
  const argv = process.argv.slice(2)
  const separator = argv.indexOf('--')
  const ours = separator === -1 ? argv : argv.slice(0, separator)
  const afterSeparator = separator === -1 ? [] : argv.slice(separator + 1)
  const build = ours.includes('--build')
  const playwrightArgs = [...ours.filter((arg) => arg !== '--build'), ...afterSeparator]

  const port = e2ePort()
  const origin = `http://localhost:${port}`

  // Which port, which folder — printed first, before anything can go wrong, so a human
  // reading two consoles side by side can tell which run they are looking at.
  console.log(`e2e: port ${port} · output ${E2E_OUT_DIR}`)

  let lock
  try {
    lock = acquire(build ? 'e2e:build' : 'e2e')
  } catch (error) {
    if (!(error instanceof E2eBusyError)) throw error
    const { pid, startedAt, label, cwd } = error.holder
    console.error(
      `e2e: BUSY — this worktree's e2e stack is held by pid ${pid} (${describeAge(startedAt)}` +
        `${label ? `, running ${label}` : ''}, from ${cwd}); one worktree runs one suite at a time, ` +
        `so start this in a second worktree or wait for that one to finish.`,
    )
    return EXIT_BUSY
  }

  // Ctrl-C must give the worktree back. A hard kill cannot be caught, which is why the
  // lock also carries its holder's pid: the next run finds the process gone and breaks
  // the lock itself rather than making somebody delete a file.
  const onSignal = () => {
    lock.release()
    process.exit(EXIT_SUITE_FAILED)
  }
  process.once('SIGINT', onSignal)
  process.once('SIGTERM', onSignal)

  try {
    if (!(await portIsFree(port))) {
      console.error(
        `e2e: PORT ${port} IS OCCUPIED but no live run holds this worktree's lock (${LOCK_PATH}) — ` +
          `it is a stray fake backend or an orphan from a dead session, and this launcher never ` +
          `slides to another port because that is how such an orphan stayed invisible; find its ` +
          `owner with: ${ownerCommand(port)}`,
      )
      return EXIT_PORT_OCCUPIED
    }

    if (build) {
      // WXT_BACKEND_URL reaches the BUILD CHILD ONLY and is never exported into this
      // process. That is load-bearing, not tidy: under Vitest `import.meta.env` mirrors
      // `process.env` unfiltered, so an exported value would silently change what
      // `wxt.config.test.ts` and `build-targets.acceptance.test.ts` compute for the e2e
      // manifest and turn a green suite red for a reason nobody would find. In the build
      // itself the passed value outranks `.env.e2e` (Vite: variables that already exist
      // when Vite runs have the highest priority), which is what makes it authoritative.
      const built = await run(WXT_CLI, ['build', '--mode', 'e2e'], { WXT_BACKEND_URL: origin })
      if (built !== 0) {
        console.error(`e2e: the --mode e2e build failed (exit ${built}); the suite was not started.`)
        return EXIT_SUITE_FAILED
      }
    }

    const suite = await run(PLAYWRIGHT_CLI, ['test', '-c', CONFIG, ...playwrightArgs], {
      SAYAGAIN_E2E_PORT: String(port),
      SAYAGAIN_E2E_BACKEND_URL: origin,
    })
    return suite === 0 ? EXIT_OK : EXIT_SUITE_FAILED
  } finally {
    process.off('SIGINT', onSignal)
    process.off('SIGTERM', onSignal)
    lock.release()
  }
}

/**
 * Is the port genuinely free? Asked by trying to bind it the same way the fake backend
 * will (all interfaces, no host argument), because that is the question that matters —
 * an HTTP probe would miss a stray process that holds the port without speaking HTTP.
 *
 * There is a gap between this check and Playwright's `webServer` binding, and it is not
 * closed here: a process that grabs the port in those milliseconds is reported by
 * Playwright's own `reuseExistingServer: false` failure instead.
 */
function portIsFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer()
    probe.once('error', (error) => resolve(error.code !== 'EADDRINUSE'))
    probe.once('listening', () => probe.close(() => resolve(true)))
    probe.listen(port)
  })
}

function ownerCommand(port) {
  return process.platform === 'win32'
    ? `netstat -ano | findstr :${port}   (then: tasklist /FI "PID eq <pid>")`
    : `lsof -i :${port}`
}

function describeAge(startedAt) {
  const started = Date.parse(startedAt)
  if (Number.isNaN(started)) return `started at ${startedAt}`
  const seconds = Math.max(0, Math.round((Date.now() - started) / 1000))
  const minutes = Math.floor(seconds / 60)
  return minutes > 0
    ? `started ${minutes}m ${seconds % 60}s ago, at ${startedAt}`
    : `started ${seconds}s ago, at ${startedAt}`
}

/** Run one of the package's own tools in this Node, inheriting the console. */
function run(cliPath, args, extraEnv) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cliPath, ...args], {
      cwd: PACKAGE_DIR,
      stdio: 'inherit',
      env: { ...process.env, ...extraEnv },
    })
    child.once('error', reject)
    child.once('close', (code, signal) => resolve(signal ? 1 : (code ?? 1)))
  })
}

// Started LAST, on purpose. `main` is async, so the first `await` inside it hands
// control back to the module body — and anything still to be evaluated up there would
// then run, and could throw, *after* the launcher had already announced itself and
// taken the lock. That is how a broken tool path once turned an exit-3 refusal into a
// bare exit 1. Nothing is left to evaluate below this line.
main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(`e2e: ${error?.message ?? error}`)
    process.exit(EXIT_SUITE_FAILED)
  },
)
