#!/usr/bin/env node
// The ONE way to start the snapshot e2e suite.
//
//   node e2e/run.mjs            # run the tests against an existing --mode e2e build
//   node e2e/run.mjs --build    # build --mode e2e first, then run
//   node e2e/run.mjs -- --grep foo   # anything that is not `--build` goes to Playwright,
//                                    # with or without the `--` (pnpm eats the first one)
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
//
// The ORDER of the steps is part of the contract, not an implementation detail:
//   port number → lock → port check → build tool lookup → build → suite.
// Nothing that can fail for a reason of its own is allowed to run before the two
// collision checks have had their say, so a collision can never arrive disguised as a
// broken toolchain. This is not hypothetical — see the note on `toolPath` below.

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { acquire, builtBackendOrigin, E2eBusyError, e2ePort, E2E_OUT_DIR, LOCK_PATH, PORT_FILE } from './occupancy.mjs'

const E2E_DIR = path.dirname(fileURLToPath(import.meta.url))
const PACKAGE_DIR = path.resolve(E2E_DIR, '..')
const CONFIG = path.join(E2E_DIR, 'playwright.config.ts')

const EXIT_OK = 0
const EXIT_SUITE_FAILED = 1
const EXIT_BUSY = 2
const EXIT_PORT_OCCUPIED = 3

/**
 * Where a build tool actually lives.
 *
 * **Called only after the lock and the port have been checked, and that ordering is a
 * rule rather than a preference.** It was briefly the other way round — the two paths
 * were resolved while this module was still being evaluated, using
 * `require.resolve('wxt/bin/wxt.mjs')`, which `wxt`'s `exports` map does not expose.
 * A run then died with a raw `ERR_PACKAGE_PATH_NOT_EXPORTED` stack *before* the port
 * check could speak, so a collision surfaced as a module error — exactly the shape
 * this whole file exists to forbid: an occupancy problem wearing something else's
 * clothes. A broken toolchain must never be able to mask a busy worktree, so tool
 * resolution happens last and reports as itself.
 *
 * Addressed by filesystem path rather than `require.resolve` for the same reason the
 * mistake was possible at all: `exports` maps are free to hide a package's own bin.
 * And by real entry file rather than the `.bin` shim, so the children can be spawned
 * WITHOUT a shell — a repo checked out under a path containing a space, or a
 * `--grep "two words"` argument, cannot then be torn in half by word-splitting.
 */
function toolPath(relative) {
  const resolved = path.join(PACKAGE_DIR, 'node_modules', ...relative.split('/'))
  if (!fs.existsSync(resolved)) {
    throw new Error(
      `cannot find ${relative} at ${resolved} — run \`pnpm install\` in this worktree first. ` +
        `(This is a toolchain problem, not a collision: the worktree's lock and port were both free.)`,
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
      `e2e: BUSY — this worktree's e2e stack is held by pid ${pid}, ${describeAge(startedAt)}` +
        `${label ? `, running ${label}` : ''}, from ${cwd}; one worktree runs one suite at a time, ` +
        `so start this in a second worktree or wait for that one to finish. ` +
        // The escape hatch, printed every time rather than kept in a document nobody is reading
        // at the moment they need it. A lock whose process has DIED is broken automatically — but
        // machines reuse process ids, so a lock left by a killed run can end up naming a pid that
        // now belongs to something else entirely, and then this refusal would repeat for ever
        // with no way out. Naming the file turns that dead end into one line of housekeeping.
        `(If pid ${pid} is plainly not an e2e run, this machine has reused its number: delete ` +
        `${LOCK_PATH} and start again.)`,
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
    // ORDER IS THE POINT, and it is asserted by the two refusals below coming first.
    // The lock is already taken; the port is checked here; only then is a build tool
    // so much as looked up (`toolPath`, below the fold). A toolchain that cannot be
    // resolved must never be able to speak before a collision has had its say —
    // otherwise an occupancy problem surfaces as somebody else's stack trace, which
    // is the whole failure mode this file exists to end.
    if (!(await portIsFree(port))) {
      // Three things can be sitting there and they have OPPOSITE remedies, so the message lists
      // them instead of asserting one. Claiming "an orphan" when it is in fact another worktree's
      // healthy run sends the reader to kill a colleague's ten-minute suite — which is precisely
      // the "one agent kills another's suite" outcome the design rejected. Two worktrees CAN land
      // on the same number: each derives its port from a hash of its own path into a range of
      // ninety, so with several trees in play a clash is unlikely rather than impossible, and the
      // fix for it is a different port here, never a dead process there.
      console.error(
        `e2e: PORT ${port} IS OCCUPIED but no live run holds this worktree's lock (${LOCK_PATH}). ` +
          `This launcher never slides to another port, because sliding past it is how this whole ` +
          `class of failure stayed invisible. It is one of three things: (1) an orphan — a fake ` +
          `backend or a hand-typed \`playwright test\` left over from a session that was killed; ` +
          `(2) another WORKTREE whose port happens to hash to ${port} as well, running perfectly ` +
          `happily; (3) an unrelated program. Find out which with: ${ownerCommand(port)} — then ` +
          `stop it if it is (1) or (3), but if it is (2), leave it alone and give THIS worktree a ` +
          `different number instead: put a free port between 3101 and 3190 in ${PORT_FILE} and ` +
          `start again — the bundle is rebuilt against the new number automatically, since the ` +
          `port is compiled into it.`,
      )
      return EXIT_PORT_OCCUPIED
    }

    // A bundle that exists but was built for a DIFFERENT port is the last collision left that
    // still wears product breakage's clothes. The origin is compiled in, so such a bundle simply
    // cannot reach the fake backend — and it does not say so: it says the extension failed to
    // talk to the backend, in thirty specs at once. It is not hypothetical either. Every worktree
    // that already carries an e2e build made against :3100 is handed its own port the first time
    // this launcher runs there, so a plain `pnpm e2e` meets it on day one. Rebuilding is the
    // honest answer rather than refusing: the promise these two commands make is that each is ONE
    // command with nothing to arrange by hand, and "now go and type the other one" breaks it.
    const alreadyBuiltFor = builtBackendOrigin()
    const staleBuild = !build && alreadyBuiltFor !== null && alreadyBuiltFor !== origin
    if (staleBuild) {
      console.log(
        `e2e: the bundle in ${E2E_OUT_DIR} was built to call ${alreadyBuiltFor}, but this worktree ` +
          `runs on ${origin} — rebuilding it first, because a bundle aimed at the wrong port fails ` +
          `as a pile of red specs and not one of them is about the product.`,
      )
    }

    if (build || staleBuild) {
      // WXT_BACKEND_URL reaches the BUILD CHILD ONLY and is never exported into this
      // process. That is load-bearing, not tidy: under Vitest `import.meta.env` mirrors
      // `process.env` unfiltered, so an exported value would silently change what
      // `wxt.config.test.ts` and `build-targets.acceptance.test.ts` compute for the e2e
      // manifest and turn a green suite red for a reason nobody would find. In the build
      // itself the passed value outranks `.env.e2e` (Vite: variables that already exist
      // when Vite runs have the highest priority), which is what makes it authoritative.
      const built = await run(toolPath('wxt/bin/wxt.mjs'), ['build', '--mode', 'e2e'], {
        WXT_BACKEND_URL: origin,
      })
      if (built !== 0) {
        console.error(`e2e: the --mode e2e build failed (exit ${built}); the suite was not started.`)
        return EXIT_SUITE_FAILED
      }
    }

    const suite = await run(toolPath('@playwright/test/cli.js'), ['test', '-c', CONFIG, ...playwrightArgs], {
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

/**
 * "held for 4m 12s (since 2026-08-10T09:32:48.855Z)". The age comes first because it is
 * the part that answers the reader's actual question — is this a run that just started,
 * or something that has been wedged all morning — and the timestamp follows for anyone
 * correlating two consoles. `startedAt` is an ISO 8601 string by contract
 * (`occupancy.mjs`), so an unparseable one means a hand-edited lock: say so rather than
 * print `NaN`.
 */
function describeAge(startedAt) {
  const started = Date.parse(startedAt)
  if (Number.isNaN(started)) return `held since an unreadable time (${startedAt})`
  const seconds = Math.max(0, Math.round((Date.now() - started) / 1000))
  const minutes = Math.floor(seconds / 60)
  const age = minutes > 0 ? `${minutes}m ${seconds % 60}s` : `${seconds}s`
  return `held for ${age} (since ${startedAt})`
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
