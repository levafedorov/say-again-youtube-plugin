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

import fs from 'node:fs'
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

/** Thrown by `acquire()` when a live run already holds this worktree's stack. */
export class E2eBusyError extends Error {
  /** @param {{ pid: number, startedAt: string, label: string, cwd: string }} holder */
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
function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

/**
 * Take this worktree's e2e stack, or refuse.
 *
 * A lock left behind by a process that is GONE is broken automatically — an orphan must
 * not wedge the worktree forever. A lock whose process is alive is never broken, not even
 * when it is this very process: a second acquire is a second run, and that is the case
 * this whole module exists to refuse.
 *
 * @param {string} [label] what the holder is doing, echoed back to whoever is refused
 * @returns {{ port: number, release: () => void }}
 * @throws {E2eBusyError} carrying `.holder = { pid, startedAt, label, cwd }`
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
    if (holder && isAlive(holder.pid)) throw new E2eBusyError(holder)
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
