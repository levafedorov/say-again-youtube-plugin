import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:net'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

// What these tests are for.
//
// `e2e/run.mjs` is the single door into the snapshot e2e stack (`docs/mvp/dd.md` DD-37). Its
// whole job is to make occupancy loud: a run that cannot have the worktree must stop and say so
// in one line naming the cause and the holder — never as a missing build directory, never as a
// product assertion failing four tests later. That is the failure DW-94 and DW-89 measured, and
// the reason it cost hours twice is that it was *quiet*.
//
// So what is asserted below is the part a human or a script actually reads: the exit code, and
// the words. A test that accepted "non-zero" would prove nothing, because the two blocked
// conditions have different remedies — wait for the other run, versus go and kill a stray.

const OCCUPANCY_URL = new URL('./occupancy.mjs', import.meta.url).href
const EXTENSION_ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..')
const RUNNER = 'e2e/run.mjs'

// The folder the e2e build has always used and, by decision, keeps using.
const E2E_OUT_DIR_NAME = 'chrome-mv3-e2e'

let modulePromise
function occupancy() {
  modulePromise ??= import(OCCUPANCY_URL)
  return modulePromise
}

// ---------------------------------------------------------------------------------------------
// The same private mutex as `occupancy.test.mjs`, for the same reason: Vitest runs test files in
// parallel, both files drive the one lock this worktree has, and two of our own tests colliding
// would manufacture exactly the false red this batch is removing. Not the product's lock.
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

beforeAll(takeTestMutex, 130_000)
afterAll(() => rmSync(MUTEX_DIR, { recursive: true, force: true }))

// ---------------------------------------------------------------------------------------------

const CHILD_ENV = (() => {
  const env = { ...process.env }
  delete env.WXT_BACKEND_URL
  delete env.SAYAGAIN_E2E_PORT
  delete env.SAYAGAIN_E2E_BACKEND_URL
  return env
})()

function killTree(pid) {
  if (pid == null) return
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' })
  else {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {}
  }
}

/**
 * Starts the launcher and collects everything it says.
 * `stopWhen` lets a test stop watching as soon as the launcher has said the thing under test,
 * so that no unit test ever ends up waiting on a real Playwright run.
 */
function startRunner(args, { stopWhen, timeout = 60_000 } = {}) {
  const child = spawn(process.execPath, [RUNNER, ...args], {
    cwd: EXTENSION_ROOT,
    env: CHILD_ENV,
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  let output = ''
  let stopped = false

  return new Promise((resolveRun) => {
    // Nothing settles until the launcher has actually gone. It holds the worktree while it
    // lives, so returning from a test with it still dying would leak the very condition these
    // tests measure into the next test.
    const settle = (code) => {
      clearTimeout(timer)
      resolveRun({ code, output })
    }
    const stopNow = () => {
      if (stopped) return
      stopped = true
      killTree(child.pid)
    }
    const timer = setTimeout(stopNow, timeout)

    const check = () => {
      if (stopped || !stopWhen) return
      if (stopWhen(output)) stopNow()
    }

    child.stdout.on('data', (chunk) => {
      output += chunk
      check()
    })
    child.stderr.on('data', (chunk) => {
      output += chunk
      check()
    })
    child.on('error', (error) => {
      output += `\n[failed to start ${RUNNER}: ${error.message}]`
      settle(null)
    })
    child.on('exit', (code) => settle(stopped ? null : code))
  })
}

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

/** Something listening on the worktree's port that holds no lock — a fake backend left behind by
 *  a session that is gone. It answers, so a launcher probing by connecting sees it too. */
function occupyPort(port) {
  return new Promise((resolveServer, rejectServer) => {
    const server = createServer((socket) => {
      socket.on('error', () => {})
      socket.on('data', () => {
        socket.end('HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
      })
    })
    server.on('error', rejectServer)
    server.listen(port, () => resolveServer(server))
  })
}

async function releasePort(server) {
  server.closeAllConnections?.()
  await new Promise((r) => server.close(r))
}

const looksLikeAMissingBuild = /not found at|no such file or directory|ENOENT/i

// ---------------------------------------------------------------------------------------------

describe('starting a run while another one has the worktree', () => {
  beforeEach(() => waitForAFreeWorktree(), 100_000)

  it('stops immediately with its own exit code, naming the process that holds it and where it is running from', async () => {
    const { acquire } = await occupancy()
    const held = acquire('the run already under way')

    let result
    try {
      result = await startRunner([], { timeout: 60_000 })
    } finally {
      held.release()
    }

    expect(result.code, `the launcher said:\n${result.output}`).toBe(2)

    // The line a person reads. A refusal that cannot name the holder is the same dead end as no
    // message at all — you are left guessing which of your own windows to close.
    expect(result.output, 'the refusal should name the process id holding the worktree').toContain(String(process.pid))

    const cwd = process.cwd()
    const namesTheDirectory = result.output.includes(cwd) || result.output.includes(cwd.replace(/\\/g, '/'))
    expect(namesTheDirectory, `the refusal should say where the holder is running from (${cwd}):\n${result.output}`).toBe(true)

    // And it must not disguise itself as the product being broken.
    expect(result.output).not.toMatch(looksLikeAMissingBuild)

    // It must also name the lock FILE, and that is not decoration. A run that is killed leaves
    // its lock behind naming a process id the machine is then free to hand to something else;
    // when that happens the refusal is correct-looking and endless, and the only way out is to
    // delete one file. A reader who is not told which file has no way out at all.
    const { LOCK_PATH } = await occupancy()
    const namesTheLockFile =
      result.output.includes(LOCK_PATH) || result.output.includes(LOCK_PATH.replace(/\\/g, '/'))
    expect(namesTheLockFile, `the refusal should name the lock file (${LOCK_PATH}):\n${result.output}`).toBe(true)
  }, 90_000)
})

describe('starting a run when the worktree port is taken by something that holds no lock', () => {
  beforeEach(() => waitForAFreeWorktree(), 100_000)

  it('stops with a different exit code from a busy run, and names the port instead of quietly moving to another one', async () => {
    const { e2ePort } = await occupancy()
    const port = e2ePort()
    const stray = await occupyPort(port)

    let result
    try {
      result = await startRunner([], { timeout: 60_000 })
    } finally {
      await releasePort(stray)
    }

    // Sliding to the next free port is the behaviour that made this whole class of failure
    // invisible: the run would go green against a server nobody owns. So the code must be the
    // stray-port one exactly — not success, and not the "another run is going" one either.
    expect(result.code, `the launcher said:\n${result.output}`).toBe(3)
    expect(result.code).not.toBe(0)
    expect(result.code).not.toBe(2)

    expect(result.output, 'the message should name the port that is taken').toContain(String(port))
    expect(result.output).not.toMatch(looksLikeAMissingBuild)

    // What is on that port cannot be known from here, and the three candidates have opposite
    // remedies. It may be an orphan to kill — or it may be ANOTHER WORKTREE that hashed to the
    // same number out of a range of ninety and is running perfectly happily, in which case
    // "find its owner and stop it" tells the reader to kill a colleague's ten-minute suite. So
    // the message has to offer the other worktree as a possibility and give the remedy that
    // belongs to it: a different number for THIS tree, in the file that remembers it.
    const { PORT_FILE } = await occupancy()
    expect(result.output, 'the message should admit the occupant may be another worktree').toMatch(/worktree/i)
    const namesThePortFile =
      result.output.includes(PORT_FILE) || result.output.includes(PORT_FILE.replace(/\\/g, '/'))
    expect(namesThePortFile, `the message should say where this worktree's port is remembered (${PORT_FILE})`).toBe(
      true,
    )
  }, 90_000)
})

describe('a run that is allowed to start', () => {
  beforeEach(() => waitForAFreeWorktree(), 100_000)

  it('says out loud which port and which build folder it is using', async () => {
    const { e2ePort } = await occupancy()
    const port = e2ePort()

    // `--help` is passed through so that no suite and no fake backend is ever started by a unit
    // test: the launcher's announcement comes before it hands over. (`--list` is not a safe
    // substitute — Playwright starts the web server for it, which leaves a fake backend on this
    // worktree's port, i.e. manufactures the exact orphan this change exists to prevent.)
    const result = await startRunner(['--', '--help'], {
      stopWhen: (out) => out.includes(String(port)) && out.includes(E2E_OUT_DIR_NAME),
      timeout: 90_000,
    })

    expect(result.output, 'the run should say which port it is using').toContain(String(port))
    expect(result.output, 'the run should say which build folder it is using').toContain(E2E_OUT_DIR_NAME)
  }, 120_000)
})

describe('the way the suite is started', () => {
  it('is one command for a run and one for a build-and-run, both going through the single launcher', () => {
    const scripts = JSON.parse(readFileSync(join(EXTENSION_ROOT, 'package.json'), 'utf8')).scripts ?? {}

    expect(scripts.e2e, 'there should still be a plain `e2e` command').toBeTypeOf('string')
    expect(scripts['e2e:build'], 'there should still be a plain `e2e:build` command').toBeTypeOf('string')

    expect(scripts.e2e).toContain('run.mjs')
    expect(scripts['e2e:build']).toContain('run.mjs')
    expect(scripts['e2e:build']).toContain('--build')

    // Nothing to start by hand: neither command asks a person to export an address or bring a
    // server up first.
    for (const command of [scripts.e2e, scripts['e2e:build']]) {
      expect(command).not.toMatch(/WXT_BACKEND_URL/)
      expect(command).not.toMatch(/fake-backend/)
    }
  })

  it('leaves the live-YouTube and Firefox runs alone — they bind no port and drive the production build', () => {
    const scripts = JSON.parse(readFileSync(join(EXTENSION_ROOT, 'package.json'), 'utf8')).scripts ?? {}

    expect(scripts['e2e:live'], 'the live-YouTube command should still exist').toBeTypeOf('string')
    expect(scripts['e2e:firefox'], 'the Firefox command should still exist').toBeTypeOf('string')

    // They have their own runner (`e2e/live/run.mjs`) and their own config; what they must not
    // do is come through the occupancy launcher, which would give them a port and a lock they
    // have no use for.
    expect(scripts['e2e:live']).not.toMatch(/(^|[^/])\be2e[\\/]run\.mjs/)
    expect(scripts['e2e:firefox']).not.toMatch(/(^|[^/])\be2e[\\/]run\.mjs/)
  })

  it('refuses a suite started by hand around the launcher, and says which command to type instead', () => {
    // A hand-typed `playwright test` holds no lock and knows no port, which is how an orphan is
    // born. The filter matches no file on purpose, so the check is fast either way: if the
    // config refuses, it refuses while loading; if it does not, Playwright merely finds no tests
    // — and says nothing about which command to use, which is what tells the two apart.
    const res = spawnSync(
      process.execPath,
      ['node_modules/@playwright/test/cli.js', 'test', '--config=e2e/playwright.config.ts', '--list', 'no_such_spec_zzz'],
      { cwd: EXTENSION_ROOT, env: CHILD_ENV, encoding: 'utf8', timeout: 120_000 },
    )

    const said = `${res.stdout ?? ''}${res.stderr ?? ''}`
    expect(res.status, `playwright said:\n${said}`).not.toBe(0)
    expect(said, 'the refusal should point at the command to type instead').toMatch(/run\.mjs|e2e:build|pnpm[^\n]*e2e/)
  }, 150_000)
})
