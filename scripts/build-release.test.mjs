#!/usr/bin/env node
// Tests for the freshness rule in scripts/build-release.mjs — the check that a build which
// did nothing cannot report success.
//
//   node --test scripts/          (pnpm test:scripts)
//
// Why this file exists. The release script's whole reason for being is that a BAD build does
// not fail: it produces a valid bundle, the store accepts it, and the only symptom appears on
// a user's screen. The script guards against a missing environment variable — but until now it
// never asked whether the bundle it was inspecting came from THIS run. `pnpm --filter` exits 0
// when the filter matches no project ("No projects matched the filters"), so a renamed package
// would make every build step "succeed" having built nothing, and the verification would then
// happily confirm yesterday's bundle: right backend host, right payment link, and yesterday's
// zip going to the store. On a laptop `.output` is almost never empty, so that is reachable
// today; in CI it is masked only by the runner starting with an empty workspace, which is a
// property of the job and not of the script.
//
// The decision itself is a pure function on purpose (`stalenessProblem`) — the alternative
// would be exercising it through a real 150-second build, which no one would run.
// `lastWriteTime` is exercised against REAL files rather than a stubbed stat, in the spirit of
// journal-local-ids.test.mjs: timestamps are exactly the kind of thing a fake gets subtly
// wrong, and the file system is the thing we are actually asking.
//
// Importing this module must not build anything. That is asserted below too, because the
// guard that makes it true is one `if` at the bottom of the script and deleting it would not
// break anything visible — it would just make `pnpm test:scripts` start compiling an
// extension.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { CLOCK_SLACK_MS, formatAge, lastWriteTime, stalenessProblem } from './build-release.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = resolve(ROOT, 'scripts', 'build-release.mjs')

const HOUR_MS = 60 * 60 * 1000

/** Run `body` against a throwaway directory and clean it up whatever happens. */
function inTempDir(body) {
  const dir = mkdtempSync(join(tmpdir(), 'sayagain-release-'))
  try {
    return body(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Write a file and set its last-write time to `agoMs` in the past. */
function writeAged(path, contents, agoMs) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, contents)
  const when = new Date(Date.now() - agoMs)
  utimesSync(path, when, when)
  return path
}

/** The question the script asks about one artifact, with the disk read included. */
const judge = (path, startedAt) =>
  stalenessProblem({ what: 'zip для магазина', path, writtenAt: lastWriteTime(path), startedAt })

// ── the rule ─────────────────────────────────────────────────────────────────

test('a zip left over from a previous run is rejected', () => {
  inTempDir((dir) => {
    const zip = writeAged(join(dir, 'say-again-1.0.0-chrome.zip'), 'PK', 18 * HOUR_MS)
    const problem = judge(zip, Date.now())

    assert.ok(problem, 'an 18-hour-old zip must not pass as this run’s output')
    assert.equal(problem.kind, 'stale')
    assert.ok(problem.ageMs > 17 * HOUR_MS)
  })
})

test('a zip produced during this run is accepted', () => {
  inTempDir((dir) => {
    const startedAt = Date.now()
    const zip = writeAged(join(dir, 'say-again-1.0.0-chrome.zip'), 'PK', 0)

    assert.equal(judge(zip, startedAt), null)
  })
})

test('a missing artifact is a loud failure, not silence', () => {
  inTempDir((dir) => {
    const problem = judge(join(dir, 'never-written.zip'), Date.now())

    assert.ok(problem)
    assert.equal(problem.kind, 'missing')
    assert.equal(problem.ageMs, null)
  })
})

// The exact shape of defect 1: `.output` is not empty, and everything the verification looks
// at is present AND correct — it is simply all from yesterday.
test('a complete, correct, yesterday bundle next to a yesterday zip still fails', () => {
  inTempDir((dir) => {
    const age = 20 * HOUR_MS
    const bundle = join(dir, 'chrome-mv3')
    const manifest = writeAged(
      join(bundle, 'manifest.json'),
      JSON.stringify({ manifest_version: 3, host_permissions: ['https://api.say-again.app/*'] }),
      age,
    )
    const chunk = writeAged(
      join(bundle, 'chunks', 'background.js'),
      'const link = "https://buy.stripe.com/5kQbJ1eOLb4u8omfvf4Rq00"',
      age,
    )
    const zip = writeAged(join(dir, 'say-again-1.0.0-chrome.zip'), 'PK', age)
    const startedAt = Date.now()

    // Everything the content checks want really is in there — that is what made this silent.
    assert.ok(JSON.parse(readFileSync(manifest, 'utf8')).host_permissions.includes('https://api.say-again.app/*'))
    assert.ok(readFileSync(chunk, 'utf8').includes('https://buy.stripe.com/'))

    for (const artifact of [manifest, chunk, zip]) {
      assert.equal(judge(artifact, startedAt)?.kind, 'stale', `${artifact} must be judged stale`)
    }
  })
})

// ── the boundary ─────────────────────────────────────────────────────────────

test('a file written at the very moment the build started is fresh', () => {
  const startedAt = 1_700_000_000_000
  assert.equal(stalenessProblem({ what: 'x', path: 'x', writtenAt: startedAt, startedAt }), null)
})

test('coarse file-system clocks do not fail an honest build', () => {
  const startedAt = 1_700_000_000_000
  const writtenAt = startedAt - (CLOCK_SLACK_MS - 1)
  assert.equal(stalenessProblem({ what: 'x', path: 'x', writtenAt, startedAt }), null)
})

test('one millisecond past the slack is already stale', () => {
  const startedAt = 1_700_000_000_000
  const writtenAt = startedAt - (CLOCK_SLACK_MS + 1)
  assert.equal(stalenessProblem({ what: 'x', path: 'x', writtenAt, startedAt })?.kind, 'stale')
})

// ── what the operator is told ────────────────────────────────────────────────

test('the message names the file, its age, and what to go and check', () => {
  const startedAt = 1_700_000_000_000
  const { message } = stalenessProblem({
    what: 'zip для магазина',
    path: './packages/extension/.output/say-again-1.0.0-chrome.zip',
    writtenAt: startedAt - 18 * HOUR_MS,
    startedAt,
  })

  assert.match(message, /zip для магазина/)
  assert.match(message, /say-again-1\.0\.0-chrome\.zip/)
  assert.match(message, /18 ч/)
  // The cause a person could otherwise stare past for an hour: steps that "passed" and built
  // nothing. Naming it is the whole difference between an error and an actionable error.
  assert.match(message, /No projects matched the filters/)
  assert.match(message, /@say-again\/extension/)
})

// A gap of seconds cannot be yesterday's bundle — yesterday's bundle is hours behind. The
// likelier cause is a clock corrected backwards mid-build, and on release day the difference
// between "go and find the renamed package" and "just run it again" is the whole message.
test('a gap of seconds also offers the clock as a suspect', () => {
  const startedAt = 1_700_000_000_000
  const { message } = stalenessProblem({ what: 'zip', path: './x.zip', writtenAt: startedAt - 10_000, startedAt })

  assert.match(message, /часы машины прыгнули назад/)
  assert.match(message, /запусти сборку ещё раз/)
})

test('an hours-old artifact is not excused by the clock', () => {
  const startedAt = 1_700_000_000_000
  const { message } = stalenessProblem({ what: 'zip', path: './x.zip', writtenAt: startedAt - 18 * HOUR_MS, startedAt })

  assert.doesNotMatch(message, /часы машины прыгнули назад/)
})

test('a missing artifact gets its own explanation, not the stale one', () => {
  const { message } = stalenessProblem({ what: 'zip для магазина', path: './x.zip', writtenAt: null, startedAt: 1 })

  assert.match(message, /не появился/)
  assert.doesNotMatch(message, /остался от прошлого запуска/)
})

test('ages are readable at every scale a person will meet', () => {
  assert.equal(formatAge(12_000), '12 с')
  assert.equal(formatAge(3 * 60_000), '3 мин')
  assert.equal(formatAge(18 * HOUR_MS + 42 * 60_000), '18 ч 42 мин')
  assert.equal(formatAge(4 * 24 * HOUR_MS), '4 сут')
})

// ── the script stays a script ────────────────────────────────────────────────

test('importing the script does not start a build', () => {
  const probe = `import(${JSON.stringify(pathToFileURL(SCRIPT).href)}).then(() => console.log('IMPORT-OK'))`
  const run = spawnSync(process.execPath, ['-e', probe], { encoding: 'utf8', timeout: 30_000 })

  assert.equal(run.status, 0, run.stderr)
  assert.match(run.stdout, /IMPORT-OK/)
  assert.doesNotMatch(run.stdout, /СБОРКА ДЛЯ CHROME WEB STORE/)
})

// The closing line is the last thing anyone reads after a release build, which makes it the
// script's most-read piece of documentation. It used to send the reader to the store's
// dashboard to upload by hand — true until this batch added `pnpm release:upload` and the
// workflow, false the moment they landed. A reader following a stale instruction does by hand
// exactly what the automation removed, and never learns the automated path exists, because
// that line is where reading stops (DEV_RULES §7.2).
test('the closing instruction names the automated paths and the review boundary', () => {
  const source = readFileSync(SCRIPT, 'utf8')

  assert.match(source, /pnpm release:upload/)
  assert.match(source, /Run workflow/)
  // Why a human still presses Submit — cited, so the next reader can check the reasoning
  // instead of assuming somebody forgot to automate it.
  assert.match(source, /DELIVERY\.md §6\.6/)
  assert.doesNotMatch(source, /Developer Dashboard/, 'the upload-by-hand instruction is no longer true')
})

// Defect 2, kept from creeping back: `wxt zip` runs the same internalBuild() that `wxt build`
// is made of (wxt/dist/core/zip.mjs vs core/build.mjs), so building before zipping compiled
// the extension twice — 155 s, then another 57 s. CI now pays that on every push.
test('the extension package is invoked exactly once', () => {
  const source = readFileSync(SCRIPT, 'utf8')
  const invocations = source.split("'--filter', '@say-again/extension'").length - 1

  assert.equal(invocations, 1, 'the extension must be built once per run, not once per step')
})
