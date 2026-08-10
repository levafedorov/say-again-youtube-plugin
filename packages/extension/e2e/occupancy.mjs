// Who owns the e2e stack right now, and on which port.
//
// The snapshot e2e suite used to be a machine-global singleton: one port (:3100),
// one build folder (`.output/chrome-mv3-e2e`), and every fixture resetting the fake
// backend before each test. Two runs anywhere on the machine therefore shared one
// server and one folder — and the damage did not announce itself. A build deleted
// another run's extension directory ("Built e2e extension not found"); an orphaned
// runner from a dead session kept POSTing `/__test/reset` into a live run, so one
// spec failed reproducibly and looked exactly like a product regression. That is the
// expensive half: occupancy accidents wearing the clothes of product breakage.
//
// The rule this module implements (dd.md DD-37) is: **the worktree is the unit of
// occupancy** — one port, one build, one run at a time.
//
//   • one port per worktree — the primary worktree keeps 3100 (the number the
//     `--mode e2e` fallback in wxt.config.ts and three committed assertions carry);
//     a linked worktree derives a stable port in 3101–3190 from its absolute path
//     and remembers it in `.output/.e2e-port`, so `pnpm e2e` after one `e2e:build`
//     still works and no run pays for a second build.
//   • one run at a time per worktree, held by an exclusive lock that NAMES its
//     holder. A second run does not queue and does not slide to another port: it is
//     refused in one line saying which pid has held the stack, since when, from where.
//
// Two runs in one worktree are not made safe by separate ports — they would compile
// one working tree that the other agent is editing, which is nondeterministic without
// saying so. Refusing is the honest answer; the way to run two suites at once is a
// second worktree.
//
// Nothing here starts a process. `e2e/run.mjs` is the only caller that matters, and
// the Playwright config refuses to run without the environment that launcher sets.
//
// ── Four things the contract has to state outright, because guessing any of them
//    wrong is silent ──────────────────────────────────────────────────────────────
//
// 1. **"This worktree" means THIS FILE's worktree, never the caller's.** Every path
//    here is derived from `import.meta.url` — the module's own location — and never
//    from `process.cwd()`. That is what keeps `e2ePort()` honest when it is called
//    from a script started somewhere else: a run driven from the repo root, from
//    `packages/extension`, or from a temp directory must all get the same port and
//    the same lock, because they are all about the same tree. Deriving from the cwd
//    would hand two callers two different answers for one worktree, which is the
//    original bug in a new costume. (`cwd` IS recorded in the lock — but only as
//    information about the holder, never as an input.)
//
// 2. **`holder.startedAt` is an ISO 8601 string** (`new Date().toISOString()`), not
//    epoch milliseconds. It is stored as text because a human reads the lock file
//    with `cat` more often than a program parses it. Callers that want an age parse
//    it with `Date.parse`; `run.mjs` renders it as `held for 4m 12s`, since the
//    refusal has to be readable at a glance, and prints the timestamp after it for
//    anyone correlating two consoles.
//
// 3. **`release()` is idempotent.** Calling it twice, or after the lock has already
//    been broken by somebody else, is a no-op and never throws — teardown paths
//    call it from a `finally` and from a signal handler, and those can overlap.
//
// 4. **A second `acquire()` in the same process is REFUSED, not re-entered.** It
//    throws `E2eBusyError` naming this very process. Re-entrancy was the tempting
//    alternative and it is wrong: a second acquire is a second run, that is the
//    thing being refused, and a re-entrant handle would mean the first `release()`
//    frees a stack the second caller still believes it holds. Nothing is written on
//    the refusal path, so a refused caller leaves no lock file behind.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const E2E_DIR = path.dirname(fileURLToPath(import.meta.url))

/** `packages/extension/.output` — gitignored, and NOT wiped by a build: `wxt build`
 *  removes only its own per-mode folder (`.output/chrome-mv3-e2e`), never the parent. */
const OUTPUT_DIR = path.resolve(E2E_DIR, '../.output')

/** The worktree's remembered port. Written once, then never moved. */
export const PORT_FILE = path.join(OUTPUT_DIR, '.e2e-port')

/** The exclusive one-run-at-a-time lock. Its contents name the holder. */
export const LOCK_PATH = path.join(OUTPUT_DIR, '.e2e-lock')

/** The build the suite loads. Printed by the launcher so two consoles are tellable apart. */
export const E2E_OUT_DIR = path.join(OUTPUT_DIR, 'chrome-mv3-e2e')

const PRIMARY_PORT = 3100
const LINKED_FIRST = 3101
const LINKED_LAST = 3190

/**
 * Thrown by `acquire()` when a live run already holds this worktree's stack.
 *
 * Exported deliberately, so a caller can tell "somebody else is running" apart from
 * "something broke" with `instanceof` rather than by matching on a message. `name`
 * stays `'E2eBusyError'` for the same reason and is part of the contract: a caller
 * that reaches this module across a module-instance boundary can still identify it.
 */
export class E2eBusyError extends Error {
  /**
   * @param {{ pid: number, startedAt: string, label: string, cwd: string }} holder
   *   `startedAt` is an ISO 8601 string — see the note at the top of this file.
   */
  constructor(holder) {
    super(
      `e2e is busy in this worktree: held by pid ${holder.pid} since ${holder.startedAt}` +
        (holder.label ? ` (${holder.label})` : '') +
        ` from ${holder.cwd}`,
    )
    this.name = 'E2eBusyError'
    this.holder = holder
  }
}

/**
 * The worktree root — the directory holding `.git`, walked up from this file.
 * Falls back to the repo layout's own root if there is no `.git` anywhere above
 * (a source export rather than a checkout), which is still a primary-shaped tree.
 */
function worktreeRoot() {
  let dir = E2E_DIR
  for (;;) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir
    const up = path.dirname(dir)
    if (up === dir) return path.resolve(E2E_DIR, '../../..')
    dir = up
  }
}

/**
 * A LINKED worktree (`git worktree add`, i.e. every track under `../say-again-<slug>`)
 * has a `.git` FILE pointing at the primary's `.git/worktrees/<name>`; the primary has
 * a `.git` DIRECTORY. That one-byte difference is the whole test, and it needs no git
 * process — which matters, because this runs before anything else in the launcher.
 */
function isLinkedWorktree(root) {
  try {
    return fs.statSync(path.join(root, '.git')).isFile()
  } catch {
    return false
  }
}

/** FNV-1a, 32-bit. Stable across machines and Node versions — the port must not move. */
function hash32(text) {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h
}

function derivePort(root) {
  if (!isLinkedWorktree(root)) return PRIMARY_PORT
  const span = LINKED_LAST - LINKED_FIRST + 1
  // Windows paths are case-insensitive, so the same tree reached through a differently
  // cased path must still answer the same number.
  return LINKED_FIRST + (hash32(path.resolve(root).toLowerCase()) % span)
}

/**
 * This worktree's e2e port. Primary worktree → 3100. Linked worktree → a number in
 * 3101–3190 derived from its absolute path, remembered in `.output/.e2e-port` so the
 * answer survives a move of the folder and so `pnpm e2e` reuses the build `e2e:build`
 * made. Reading is the fast path; the file is created on first ask.
 *
 * @returns {number}
 */
export function e2ePort() {
  const remembered = readPortFile()
  if (remembered !== null) return remembered

  const port = derivePort(worktreeRoot())
  fs.mkdirSync(OUTPUT_DIR, { recursive: true })
  fs.writeFileSync(PORT_FILE, `${port}\n`, 'utf8')
  return port
}

function readPortFile() {
  let raw
  try {
    raw = fs.readFileSync(PORT_FILE, 'utf8')
  } catch {
    return null
  }
  const port = Number(raw.trim())
  // A corrupt or out-of-range file is treated as absent rather than obeyed — an
  // unusable port here would surface as an unexplained connection failure much later.
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return null
  return port
}

/** `http://localhost:<this worktree's port>` — the origin the e2e build is built to call. */
export function backendOrigin() {
  return `http://localhost:${e2ePort()}`
}

/**
 * The origin the bundle currently sitting in `.output/chrome-mv3-e2e` was BUILT to call, or
 * `null` when there is no build to ask.
 *
 * The port is **compiled into the bundle** — `host_permissions` and the runtime `BACKEND_URL`
 * both come from `WXT_BACKEND_URL` at build time — so a bundle made for one port cannot reach a
 * fake backend on another. That mismatch is the one occupancy accident left that still wears the
 * clothes of product breakage: nothing about it says "wrong port", it says "the extension could
 * not talk to the backend", thirty times, in thirty specs.
 *
 * It also has a guaranteed first occurrence rather than a hypothetical one. Every worktree that
 * already holds an e2e build made against `:3100` is given its own port the moment this rule
 * lands, and a plain `pnpm e2e` would then drive yesterday's bundle at a backend it cannot
 * reach. `run.mjs` asks this question and rebuilds instead, out loud.
 */
export function builtBackendOrigin() {
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(E2E_OUT_DIR, 'manifest.json'), 'utf8'))
    const hosts = Array.isArray(manifest.host_permissions) ? manifest.host_permissions : []
    const local = hosts.find((entry) => typeof entry === 'string' && /^https?:\/\/localhost:\d+\//.test(entry))
    return local ? new URL(local).origin : null
  } catch {
    // No build yet, or a manifest that cannot be read: either way there is nothing here to
    // contradict this worktree's port, and inventing a mismatch would cost a needless rebuild.
    return null
  }
}

/** @returns {{ pid: number, startedAt: string, label: string, cwd: string } | null} */
function readHolder() {
  try {
    const holder = JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8'))
    if (!holder || typeof holder.pid !== 'number') return null
    return {
      pid: holder.pid,
      startedAt: typeof holder.startedAt === 'string' ? holder.startedAt : 'an unknown time',
      label: typeof holder.label === 'string' ? holder.label : '',
      cwd: typeof holder.cwd === 'string' ? holder.cwd : 'an unknown directory',
    }
  } catch {
    // Missing, half-written or corrupt — in every case nobody nameable holds it.
    return null
  }
}

/**
 * Is that process still there? `kill(pid, 0)` sends no signal; it only asks. EPERM means
 * the process exists and belongs to somebody else, which is still "alive" — treating it
 * as dead would let one user's run break another's lock.
 */
function pidExists(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

/** When this machine last booted, in epoch milliseconds. `os.uptime()` is seconds since boot. */
function bootedAt() {
  return Date.now() - os.uptime() * 1000
}

/**
 * How far a lock has to predate the boot before it counts as written in an earlier session.
 * The clock can be corrected AFTER boot (a laptop resuming and reaching an NTP server is the
 * ordinary case), which moves the computed boot moment later than the real one — so a lock
 * taken minutes after a genuine boot could otherwise look older than it. The margin makes the
 * check conservative in the only direction that matters: it can fail to notice a stale lock,
 * never mistake a live one for stale.
 */
const BOOT_MARGIN_MS = 5 * 60_000

/**
 * Is the run that wrote this lock still going?
 *
 * TWO questions, and the second one is why this is not simply `kill(pid, 0)`. **Operating
 * systems reuse process ids.** A lock left behind by a run that was killed — which happens
 * routinely, since a hard kill cannot be caught and even this module's own tests produce one —
 * names a pid that the machine is free to hand to something else later. Ask the bare pid and
 * the answer becomes "alive" for ever: the worktree is refused every single time, held by a
 * browser tab or a compiler that has never heard of e2e, and the automatic stale-breaking this
 * file promises never fires.
 *
 * The large, ordinary half of that is closed exactly and for free: **a lock written before this
 * machine booted cannot be held by anything running now**, whatever the pid says, because no
 * process survives a restart. That covers the shape it actually takes — a run killed on Friday,
 * the machine restarted over the weekend, pid numbering starting again from the bottom.
 *
 * What remains is a pid recycled inside one uninterrupted session, which no portable Node API
 * can settle. It is not left silent: `run.mjs` prints the lock file's own path in the refusal,
 * so a reader who recognises the named process as nothing to do with e2e has exactly one file
 * to delete and is told so.
 */
function holderIsLive(holder) {
  const startedAt = Date.parse(holder.startedAt)
  // An unreadable timestamp proves nothing either way, so it falls through to the pid question
  // rather than counting as stale: breaking a live run's lock is the worse of the two mistakes.
  if (!Number.isNaN(startedAt) && startedAt < bootedAt() - BOOT_MARGIN_MS) return false
  return pidExists(holder.pid)
}

/**
 * Take this worktree's e2e stack, or refuse.
 *
 * A lock left behind by a process that is GONE — or by one that cannot be running at all,
 * because the lock predates this machine's boot — is broken automatically: an orphan must
 * not wedge the worktree forever. A lock whose process is alive is never broken, not even
 * when it is this very process: a second acquire is a second run, and that is the case
 * this whole module exists to refuse (see point 4 at the top of this file).
 *
 * The returned `release` is idempotent (point 3) and removes only a lock this call
 * actually owns, matched on pid AND start time.
 *
 * @param {string} [label] what the holder is doing, echoed back to whoever is refused
 * @returns {{ port: number, release: () => void }}
 * @throws {E2eBusyError} carrying `.holder = { pid, startedAt: ISO 8601 string, label, cwd }`
 */
export function acquire(label = '') {
  const port = e2ePort()
  fs.mkdirSync(OUTPUT_DIR, { recursive: true })

  const mine = {
    pid: process.pid,
    startedAt: new Date().toISOString(),
    label,
    cwd: process.cwd(),
  }

  if (!writeLockExclusively(mine)) {
    const holder = readHolder()
    if (holder && holderIsLive(holder)) throw new E2eBusyError(holder)
    // Stale (the recorded process is gone) or unreadable: clear it and try exactly once
    // more. If that loses, somebody won the race legitimately and is named.
    fs.rmSync(LOCK_PATH, { force: true })
    if (!writeLockExclusively(mine)) {
      throw new E2eBusyError(
        readHolder() ?? { pid: 0, startedAt: 'an unknown time', label: '', cwd: 'an unknown directory' },
      )
    }
  }

  let released = false
  return {
    port,
    release() {
      if (released) return
      released = true
      // Only ever remove OUR lock. If a stale-breaking race handed it to somebody else
      // while we ran, tearing theirs down would recreate the exact bug this file fixes.
      const holder = readHolder()
      if (holder && holder.pid === mine.pid && holder.startedAt === mine.startedAt) {
        fs.rmSync(LOCK_PATH, { force: true })
      }
    },
  }
}

/** `wx` is an atomic create-or-fail at the filesystem level — no read-then-write window. */
function writeLockExclusively(record) {
  try {
    fs.writeFileSync(LOCK_PATH, JSON.stringify(record), { encoding: 'utf8', flag: 'wx' })
    return true
  } catch (error) {
    if (error.code === 'EEXIST') return false
    throw error
  }
}
