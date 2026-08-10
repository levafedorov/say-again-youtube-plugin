import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach } from 'vitest'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync, statSync } from 'node:fs'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import { tmpdir, uptime } from 'node:os'
import { fileURLToPath } from 'node:url'

// What these tests are for.
//
// The e2e stack used to be a machine-wide singleton: one port (3100), one build folder, and
// every fixture calling `POST /__test/reset` before each test. Two runs on one machine therefore
// wiped each other's state, and — the expensive half — every one of those failures read as
// product breakage: a missing build directory, a spec failing "reproducibly in isolation".
// The decision that replaces it is `docs/mvp/dd.md` DD-37; the measured damage is DW-94 and
// DW-89 in `_bmad-output/implementation-artifacts/deferred-work.md`.
//
// So the properties worth defending here are the ones whose failure is *silent*: a port that
// drifts, a lock that is quietly shared, a holder whose name is missing from the message. Each
// test below is named after what a person or a machine would observe.

const OCCUPANCY_URL = new URL('./occupancy.mjs', import.meta.url).href
const EXTENSION_ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..')

/** The module is loaded lazily so that a missing implementation fails each test with its own
 *  message instead of killing collection of the whole file. */
let modulePromise
function occupancy() {
  modulePromise ??= import(OCCUPANCY_URL)
  return modulePromise
}

// ---------------------------------------------------------------------------------------------
// A mutex of our own, so that this file and `run.test.mjs` never fight over the real lock.
//
// Vitest runs test files in parallel workers. Both of our files exercise the one lock this
// worktree has, and two of our own tests colliding would produce exactly the kind of false red
// this batch exists to remove. This is our own file in the OS temp dir — it is not the product's
// lock and tells the implementation nothing.
// ---------------------------------------------------------------------------------------------
const MUTEX_DIR = join(
  tmpdir(),
  `sayagain-occupancy-tests-${createHash('sha1').update(EXTENSION_ROOT).digest('hex').slice(0, 8)}.lock`,
)
const MUTEX_STALE_MS = 3 * 60_000

async function takeTestMutex() {
  const deadline = Date.now() + 120_000
  for (;;) {
    try {
      mkdirSync(MUTEX_DIR)
      return
    } catch {
      try {
        if (Date.now() - statSync(MUTEX_DIR).mtimeMs > MUTEX_STALE_MS) rmSync(MUTEX_DIR, { recursive: true, force: true })
      } catch {}
      if (Date.now() > deadline) throw new Error(`another copy of these tests held ${MUTEX_DIR} for two minutes`)
      await new Promise((r) => setTimeout(r, 200))
    }
  }
}
function dropTestMutex() {
  rmSync(MUTEX_DIR, { recursive: true, force: true })
}

beforeAll(takeTestMutex, 130_000)
afterAll(dropTestMutex)

// ---------------------------------------------------------------------------------------------
// Child-process helpers. Anything about *another* run has to be measured with another process:
// a lock file can claim whatever it likes about a process id, and the only honest way to find
// out whether it is telling the truth is to own a process and then kill it.
// ---------------------------------------------------------------------------------------------
const CHILD_ENV = (() => {
  const env = { ...process.env }
  delete env.WXT_BACKEND_URL
  delete env.SAYAGAIN_E2E_PORT
  delete env.SAYAGAIN_E2E_BACKEND_URL
  return env
})()

function runInChild(source, timeout = 30_000) {
  return spawnSync(process.execPath, ['--input-type=module', '-e', source], {
    cwd: EXTENSION_ROOT,
    encoding: 'utf8',
    env: CHILD_ENV,
    timeout,
  })
}

function childOutput(res) {
  return `${res.stdout ?? ''}${res.stderr ?? ''}`.trim()
}

function killTree(pid) {
  if (pid == null) return
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' })
  else {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {}
  }
}

const liveChildren = new Set()

/** Starts a second process that takes the worktree's lock and then just sits there. It releases
 *  only when told to over the IPC channel — so "killed without releasing" is a state we can
 *  actually produce, which is the only way to test that a stale lock is broken. */
function startHolder(label) {
  const source = `
import { acquire } from ${JSON.stringify(OCCUPANCY_URL)}
const handle = acquire(${JSON.stringify(label)})
process.send({ pid: process.pid, port: handle.port })
process.on('message', (message) => {
  if (message === 'release') { handle.release(); process.exit(0) }
})
setInterval(() => {}, 1000)
`
  const child = spawn(process.execPath, ['--input-type=module', '-e', source], {
    cwd: EXTENSION_ROOT,
    env: CHILD_ENV,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  })
  liveChildren.add(child)

  let noise = ''
  child.stdout.on('data', (d) => (noise += d))
  child.stderr.on('data', (d) => (noise += d))

  const ready = new Promise((resolveReady, rejectReady) => {
    const timer = setTimeout(() => rejectReady(new Error(`the holder never took the lock: ${noise}`)), 20_000)
    child.once('message', (m) => {
      clearTimeout(timer)
      resolveReady(m)
    })
    child.once('exit', (code) => {
      clearTimeout(timer)
      rejectReady(new Error(`the holder exited with code ${code} before taking the lock: ${noise}`))
    })
  })

  const exited = new Promise((resolveExit) => child.once('exit', () => resolveExit()))

  return { child, ready, exited, get noise() { return noise } }
}

afterEach(() => {
  for (const child of liveChildren) killTree(child.pid)
  liveChildren.clear()
})

/** Waits until nothing is holding this worktree. A real `pnpm e2e` started by hand in the same
 *  worktree legitimately holds it for minutes; these tests need it, so they wait for it rather
 *  than reporting somebody else's run as a broken lock. */
async function waitForAFreeWorktree(timeoutMs = 90_000) {
  const { acquire } = await occupancy()
  const deadline = Date.now() + timeoutMs
  let last
  for (;;) {
    try {
      acquire('checking the worktree is free').release()
      return
    } catch (error) {
      last = error
      if (Date.now() > deadline) {
        throw new Error(
          'these tests need this worktree\'s e2e lock and it was held for the whole wait by ' +
            `${JSON.stringify(last?.holder ?? null)} — that is another run, not a broken lock; ` +
            'let it finish and run the tests again',
        )
      }
      await new Promise((r) => setTimeout(r, 500))
    }
  }
}

function isLinkedWorktree() {
  const at = (arg) => {
    const res = spawnSync('git', ['rev-parse', arg], { cwd: EXTENSION_ROOT, encoding: 'utf8' })
    return resolve(EXTENSION_ROOT, (res.stdout ?? '').trim())
  }
  return at('--git-dir') !== at('--git-common-dir')
}

// ---------------------------------------------------------------------------------------------

describe('the port a worktree runs its e2e stack on', () => {
  it('is the same number every time it is asked for, within one process', async () => {
    const { e2ePort } = await occupancy()
    const first = e2ePort()

    expect(Number.isInteger(first)).toBe(true)
    expect(first).toBeGreaterThan(1023)
    expect(first).toBeLessThan(65_536)
    expect(e2ePort()).toBe(first)
    expect(e2ePort()).toBe(first)
  })

  it('is the same number when a completely separate process asks from the same folder', async () => {
    const { e2ePort } = await occupancy()
    const here = e2ePort()

    const res = runInChild(`
import { e2ePort } from ${JSON.stringify(OCCUPANCY_URL)}
process.stdout.write(String(e2ePort()))
`)

    expect(childOutput(res), 'a second process asking for the port').toContain(String(here))
    expect(Number(res.stdout.trim())).toBe(here)
  })

  it('is written down, so the answer survives the process that first worked it out', async () => {
    const { e2ePort, PORT_FILE } = await occupancy()
    const port = e2ePort()

    expect(existsSync(PORT_FILE), `${PORT_FILE} should exist after the port has been worked out`).toBe(true)
    expect(Number(readFileSync(PORT_FILE, 'utf8').trim())).toBe(port)
  })

  it('is worked out again, to the same number, if the note it was written on is lost', async () => {
    const { e2ePort, PORT_FILE } = await occupancy()
    const port = e2ePort()
    const saved = existsSync(PORT_FILE) ? readFileSync(PORT_FILE, 'utf8') : null

    try {
      rmSync(PORT_FILE, { force: true })

      const res = runInChild(`
import { e2ePort } from ${JSON.stringify(OCCUPANCY_URL)}
process.stdout.write(String(e2ePort()))
`)

      expect(childOutput(res), 'asking for the port with no note on disk').toContain(String(port))
      expect(existsSync(PORT_FILE), 'the note should have been written again').toBe(true)
      expect(Number(readFileSync(PORT_FILE, 'utf8').trim())).toBe(port)
    } finally {
      if (saved !== null) writeFileSync(PORT_FILE, saved)
    }
  })

  it('never moves once a worktree has been given one, even if the number could have been derived differently', async () => {
    const { e2ePort, PORT_FILE } = await occupancy()
    if (!isLinkedWorktree()) {
      // A primary checkout is pinned to one number by decision, so there is nothing to remember.
      return
    }
    const port = e2ePort()
    const saved = readFileSync(PORT_FILE, 'utf8')
    const remembered = port >= 3190 ? port - 1 : port + 1

    try {
      writeFileSync(PORT_FILE, String(remembered))

      const res = runInChild(`
import { e2ePort } from ${JSON.stringify(OCCUPANCY_URL)}
process.stdout.write(String(e2ePort()))
`)

      expect(Number((res.stdout ?? '').trim()), childOutput(res)).toBe(remembered)
    } finally {
      writeFileSync(PORT_FILE, saved)
    }
  })

  // The one place in these tests that spells the numbers out. It is written once, as a single
  // either/or, because the rule itself is a single either/or (DD-37): a primary checkout keeps
  // the number every document, the build config fallback and three committed assertions already
  // carry; anything else gets a number of its own out of the way of it.
  it('is 3100 in a primary checkout, and a number of its own between 3101 and 3190 in a linked worktree', async () => {
    const { e2ePort } = await occupancy()
    const port = e2ePort()

    if (isLinkedWorktree()) {
      expect(port).toBeGreaterThanOrEqual(3101)
      expect(port).toBeLessThanOrEqual(3190)
      expect(port).not.toBe(3100)
    } else {
      expect(port).toBe(3100)
    }
  })

  it('is the port the fake backend address points at, spelled the way the build expects it', async () => {
    const { e2ePort, backendOrigin } = await occupancy()
    const port = e2ePort()

    expect(backendOrigin()).toBe(`http://localhost:${port}`)

    const url = new URL(backendOrigin())
    expect(url.protocol).toBe('http:')
    expect(url.hostname).toBe('localhost')
    expect(url.port).toBe(String(port))
    expect(url.pathname).toBe('/')
  })

  it('is remembered in this worktree, not somewhere shared with every other checkout', async () => {
    const { PORT_FILE, LOCK_PATH } = await occupancy()

    expect(typeof PORT_FILE).toBe('string')
    expect(isAbsolute(PORT_FILE)).toBe(true)
    expect(basename(PORT_FILE)).toBe('.e2e-port')
    expect(basename(dirname(PORT_FILE))).toBe('.output')

    expect(typeof LOCK_PATH).toBe('string')
    expect(isAbsolute(LOCK_PATH)).toBe(true)
    expect(LOCK_PATH).not.toBe(PORT_FILE)
  })
})

describe('one run at a time in one worktree', () => {
  beforeEach(() => waitForAFreeWorktree(), 100_000)

  it('hands the run the port it is about to use, and lets the next run in once the first is finished', async () => {
    const { acquire, e2ePort } = await occupancy()
    const port = e2ePort()

    const first = acquire('first run')
    expect(first.port).toBe(port)
    first.release()

    const second = acquire('second run')
    expect(second.port).toBe(port)
    second.release()
  })

  it('refuses a second run while another process is still running, and says who is holding it', async () => {
    const { acquire } = await occupancy()
    const holder = startHolder('the run already in progress')
    const { pid } = await holder.ready

    let thrown
    try {
      const handle = acquire('the run that should be refused')
      handle.release()
    } catch (error) {
      thrown = error
    }

    expect(thrown, 'a second run started while another one is live must not be allowed through').toBeDefined()
    expect([thrown?.name, thrown?.constructor?.name]).toContain('E2eBusyError')

    // A message that cannot name the holder is the useless message this whole change exists to
    // replace, so every field is checked, not just the object's presence.
    const who = thrown.holder
    expect(who, 'the refusal must carry who is holding the worktree').toBeDefined()
    expect(who.pid).toBe(pid)
    expect(typeof who.cwd).toBe('string')
    expect(who.cwd.length).toBeGreaterThan(0)
    expect(isAbsolute(who.cwd)).toBe(true)
    expect(who.label).toBe('the run already in progress')
    const startedAt = new Date(who.startedAt).getTime()
    expect(Number.isFinite(startedAt), `startedAt was ${String(who.startedAt)}`).toBe(true)
    expect(startedAt).toBeLessThanOrEqual(Date.now() + 5_000)
    expect(startedAt).toBeGreaterThan(Date.now() - 10 * 60_000)
  }, 60_000)

  it('never takes the worktree away from a run that is still alive, however many times it is asked', async () => {
    const { acquire } = await occupancy()
    const holder = startHolder('the long run')
    await holder.ready

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      let thrown
      try {
        const handle = acquire(`attempt ${attempt}`)
        handle.release()
      } catch (error) {
        thrown = error
      }
      expect(thrown, `attempt ${attempt} was let through while the first run was still alive`).toBeDefined()
    }

    holder.child.send('release')
    await holder.exited

    const afterwards = acquire('the run that waited its turn')
    afterwards.release()
  }, 60_000)

  // ── process ids get handed out again, and a lock that does not know that is a lock for ever ──
  //
  // A run that is killed cannot release anything, so a lock file naming a dead process is an
  // everyday leftover — these very tests produce one. The danger is what happens to that number
  // afterwards: the machine is free to give the same process id to something completely
  // unrelated, and a check that asks only "does this pid exist?" then answers "yes, still busy"
  // for ever, about a browser tab that has never heard of e2e. The worktree would be refused
  // every time with no way out.

  it('lets a run in when the lock was written before the machine last booted, even though the process id is alive', async () => {
    const { acquire, LOCK_PATH } = await occupancy()

    // The process id here is deliberately a LIVE one — this very test process — because that is
    // exactly what a reused number looks like from the outside: a real, running program that has
    // nothing to do with e2e. What makes the lock stale is not the number, it is that the lock
    // was written before this machine came up, and nothing that was running then is running now.
    const beforeBoot = new Date(Date.now() - uptime() * 1000 - 24 * 60 * 60_000).toISOString()
    writeFileSync(
      LOCK_PATH,
      JSON.stringify({ pid: process.pid, startedAt: beforeBoot, label: 'e2e', cwd: process.cwd() }),
    )

    try {
      const handle = acquire('the run after the machine was restarted')
      handle.release()
    } finally {
      rmSync(LOCK_PATH, { force: true })
    }
  })

  it('still refuses when that same live process took the lock in this session — the boot check must not become a way to steal a live lock', async () => {
    const { acquire, LOCK_PATH } = await occupancy()

    writeFileSync(
      LOCK_PATH,
      JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), label: 'e2e', cwd: process.cwd() }),
    )

    let thrown
    try {
      acquire('the run that should be refused').release()
    } catch (error) {
      thrown = error
    } finally {
      rmSync(LOCK_PATH, { force: true })
    }

    expect(thrown, 'a lock taken in this session by a live process must still be honoured').toBeDefined()
    expect([thrown?.name, thrown?.constructor?.name]).toContain('E2eBusyError')
  })

  it('does not stay locked for ever after the session that held it died without tidying up', async () => {
    const { acquire, e2ePort } = await occupancy()
    const holder = startHolder('a session that will be killed')
    await holder.ready

    // Killed the way a closed terminal or a crashed agent kills things: no chance to release,
    // the lock file is left behind claiming a process id that no longer exists.
    killTree(holder.child.pid)
    await holder.exited

    const handle = acquire('the run after the crash')
    expect(handle.port).toBe(e2ePort())
    handle.release()
  }, 60_000)
})

describe('which address the bundle on disk was actually built to call', () => {
  // The port is COMPILED INTO the bundle, so a build made for one number cannot reach a fake
  // backend on another — and it does not say so. It says the extension could not talk to the
  // backend, in one spec after another, which is product breakage's exact appearance. Every
  // worktree that already holds a build made against :3100 meets this the first time it is
  // given a port of its own, so the launcher has to be able to ask the question.

  it('is read out of the built bundle itself, and is this worktree’s own address when the build is current', async () => {
    const { builtBackendOrigin, backendOrigin, E2E_OUT_DIR } = await occupancy()
    const manifestPath = join(E2E_OUT_DIR, 'manifest.json')

    if (!existsSync(manifestPath)) {
      // No build in this worktree yet: then there is nothing on disk to contradict the port, and
      // saying so is the whole answer. (The launcher must not manufacture a rebuild out of it.)
      expect(builtBackendOrigin()).toBeNull()
      return
    }

    expect(builtBackendOrigin()).toBe(backendOrigin())
  })

  it('reports the OTHER address when the bundle on disk was built for a different port', async () => {
    const { builtBackendOrigin, E2E_OUT_DIR } = await occupancy()
    const manifestPath = join(E2E_OUT_DIR, 'manifest.json')
    if (!existsSync(manifestPath)) return

    const saved = readFileSync(manifestPath, 'utf8')
    try {
      const manifest = JSON.parse(saved)
      manifest.host_permissions = ['*://*.youtube.com/*', 'http://localhost:3999/*']
      writeFileSync(manifestPath, JSON.stringify(manifest))

      expect(builtBackendOrigin()).toBe('http://localhost:3999')
    } finally {
      writeFileSync(manifestPath, saved)
    }
  })

  it('says nothing at all when there is no bundle to ask, rather than guessing', async () => {
    const { builtBackendOrigin, E2E_OUT_DIR } = await occupancy()
    const manifestPath = join(E2E_OUT_DIR, 'manifest.json')
    if (!existsSync(manifestPath)) {
      expect(builtBackendOrigin()).toBeNull()
      return
    }

    const asideBy = `${manifestPath}.review-probe`
    renameSync(manifestPath, asideBy)
    try {
      expect(builtBackendOrigin()).toBeNull()
    } finally {
      renameSync(asideBy, manifestPath)
    }
  })
})

describe('the address of the fake backend never escapes into the surrounding shell', () => {
  it('is not already in the environment of the unit suite', () => {
    // DD-37 is explicit that this one is load-bearing rather than tidy: under Vitest
    // `import.meta.env` mirrors `process.env` unfiltered, so an exported WXT_BACKEND_URL
    // silently changes what the build-config tests compute and turns a green suite red for a
    // reason nobody would find.
    expect(process.env.WXT_BACKEND_URL, 'WXT_BACKEND_URL must not be exported into a test run').toBeUndefined()
  })

  it('is not exported by working out the port, the address, or by taking the worktree', async () => {
    await waitForAFreeWorktree()

    const res = runInChild(`
import { e2ePort, backendOrigin, acquire } from ${JSON.stringify(OCCUPANCY_URL)}
e2ePort()
backendOrigin()
const handle = acquire('env check')
handle.release()
process.stdout.write(JSON.stringify({
  WXT_BACKEND_URL: process.env.WXT_BACKEND_URL ?? null,
  SAYAGAIN_E2E_PORT: process.env.SAYAGAIN_E2E_PORT ?? null,
  SAYAGAIN_E2E_BACKEND_URL: process.env.SAYAGAIN_E2E_BACKEND_URL ?? null,
}))
`)

    let seen
    try {
      seen = JSON.parse((res.stdout ?? '').trim())
    } catch {
      throw new Error(`the child did not report its environment: ${childOutput(res)}`)
    }

    expect(seen).toEqual({ WXT_BACKEND_URL: null, SAYAGAIN_E2E_PORT: null, SAYAGAIN_E2E_BACKEND_URL: null })
  }, 130_000)
})
