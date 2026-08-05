#!/usr/bin/env node
// Tests for the freshness rule in scripts/build-release.mjs — the check that a build which
// did nothing cannot report success.
//
//   pnpm test:scripts   (or node --test "scripts/**/*.test.mjs")
//
// The directory form, `node --test scripts/`, does NOT work: node treats each positional
// argument as a glob and tries to run the directory itself as a test file, so it exits red
// having run nothing — which reads as "the script tests are broken" when they are green.
// Verified on node v24.4.1. scripts/cws-upload.test.mjs asserts the glob form in package.json
// for this reason; this header used to contradict it.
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
// BUT A RULE NOBODY CONSULTS IS NOT A GUARD, and testing only the pure function was this
// file's first and worst mistake. Review proved it by mutation: deleting all three
// `requireFresh(` calls left every test green, and — nastier — moving `startedAt = Date.now()`
// to AFTER the build steps also left every test green, while completely disarming the check,
// because a start time taken after the build is later than every file on disk. It deletes
// nothing and reads as a harmless reordering. That is this batch's own subject, one level
// down: the tests ran, they just guarded the wrong place.
//
// So the centre of gravity here is `runScript()` below, which runs the WHOLE script the way a
// person does, with a stub package manager on PATH that prints "No projects matched the
// filters" and exits 0 — the exact shape of the defect. It needs no real build and takes
// milliseconds, because the fake repository it runs against is built here. A test that ran a
// real two-minute build has no place in a per-push suite.
//
// Importing this module must not build anything. That is asserted below too, because the
// guard that makes it true is one `if` at the bottom of the script and deleting it would not
// break anything visible — it would just make `pnpm test:scripts` start compiling an
// extension.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import {
  BACKEND_URL,
  CLOCK_SLACK_MS,
  STRIPE_PAYMENT_LINK,
  closingInstructions,
  formatAge,
  lastWriteTime,
  stalenessProblem,
} from './build-release.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = resolve(ROOT, 'scripts', 'build-release.mjs')

const HOUR_MS = 60 * 60 * 1000

/** Run `body` against a throwaway directory and clean it up whatever happens. */
function inTempDir(body) {
  const dir = mkdtempSync(join(tmpdir(), 'sayagain-release-'))
  try {
    return body(dir)
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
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

// ── running the whole script ─────────────────────────────────────────────────

// A bundle the script's content checks are happy with: the real backend origin, the real
// payment link. Taken from the script's own constants rather than copied, so a fixture cannot
// quietly stop resembling what is actually searched for.
const MANIFEST_BODY = JSON.stringify({ manifest_version: 3, host_permissions: [`${new URL(BACKEND_URL).origin}/*`] })
const BACKGROUND_BODY = `const link = ${JSON.stringify(STRIPE_PAYMENT_LINK)}\n`

/**
 * The stub package manager, in two modes, both driven by one node helper so the behaviour is
 * written once and not twice in two shell dialects:
 *
 *   • by default it MATCHES NOTHING — prints exactly what pnpm prints when a `--filter` hits no
 *     project, and exits 0. That is the defect in one file: the "successful" step that built
 *     nothing.
 *   • with STUB_BUILD_MS set it pretends to be an honest build — writes the artifacts with
 *     current timestamps, and takes time doing it, which is the part that matters. A real run
 *     builds `shared` roughly a hundred seconds before the checks look at it, and a freshness
 *     rule that measured from the wrong end would call that healthy build stale.
 *
 * Either way it records the arguments it was handed, so a test can ask what the script actually
 * requested rather than counting words in the source.
 */
function writeStubPnpm(root, binDir) {
  mkdirSync(binDir, { recursive: true })
  const helper = join(root, 'stub-pnpm.mjs')
  writeFileSync(helper, STUB_HELPER)

  if (process.platform === 'win32') {
    // The script runs pnpm through a shell, which on Windows resolves `pnpm` to `pnpm.cmd`.
    writeFileSync(
      join(binDir, 'pnpm.cmd'),
      ['@echo off', `node "${helper}" %*`, 'exit /b %ERRORLEVEL%', ''].join('\r\n'),
    )
  } else {
    const stub = join(binDir, 'pnpm')
    writeFileSync(stub, ['#!/bin/sh', `exec node "${helper}" "$@"`, ''].join('\n'))
    chmodSync(stub, 0o755)
  }
}

/** Runs as the stub package manager. Kept as a string so the fake repo is self-contained. */
const STUB_HELPER = `
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const args = process.argv.slice(2)
appendFileSync(process.env.STUB_LOG, args.join(' ') + '\\n')

const buildMs = Number(process.env.STUB_BUILD_MS || 0)
if (!buildMs) {
  // The whole defect: a filter that matched nothing, reported as success.
  console.log('No projects matched the filters')
  process.exit(0)
}

const put = (path, body) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, body) }
const root = process.env.STUB_ROOT
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

if (args.includes('@say-again/shared')) {
  put(join(root, 'packages/shared/dist/index.js'), 'export const contracts = 1\\n')
} else {
  // Output appears at the END of a build, which is what opens the gap between the shared
  // package and the checks.
  sleep(buildMs)
  const out = join(root, 'packages/extension/.output')
  put(join(out, 'chrome-mv3/manifest.json'), process.env.STUB_MANIFEST)
  put(join(out, 'chrome-mv3/background.js'), process.env.STUB_BACKGROUND)
  // STUB_SKIP_ZIP: a build that refreshed the bundle but left the archive alone — the one
  // state that isolates the zip's own freshness check from every other artifact's.
  if (!process.env.STUB_SKIP_ZIP) put(join(out, process.env.STUB_ZIP_NAME), 'PK')
}
console.log('build ok')
`

/**
 * A throwaway copy of the repository: the REAL script (copied byte for byte, so the call sites
 * and the placement of `startedAt` are the ones under test), a minimal extension package, a
 * built `shared`, and an `.output` that already holds a complete and CORRECT bundle — right
 * host_permissions, right payment link. Everything is then aged by `ageMs`, which is the whole
 * point: this is what a previous run leaves behind.
 *
 * The script derives its root from its own location, so copying it is what lets a test drive
 * it without going anywhere near the real working tree. Nothing here ages a real file.
 */
/**
 * Every artifact gets its OWN age handle, and that is not tidiness — it is the whole reason
 * this harness can prove anything. The first version had one age for the bundle and let the
 * shared package default to it, so every scenario that aged anything aged `shared` too; the
 * shared check runs first, the script died there, and the three checks behind it were never
 * reached by any test. All three could be deleted individually — or together — with the suite
 * fully green. One site's work was being credited to four.
 */
function makeFakeRepo({
  ageMs = 0,
  zips = ['say-again-9.9.9-chrome.zip'],
  bundle = true,
  sharedAgeMs = null,
  manifestAgeMs = null,
  paymentFileAgeMs = null,
  zipAgeMs = null,
  extras = {},
  background = BACKGROUND_BODY,
} = {}) {
  const root = mkdtempSync(join(tmpdir(), 'sayagain-run-'))
  const aged = (path, contents, ms) => writeAged(path, contents, ms)

  mkdirSync(join(root, 'scripts'), { recursive: true })
  copyFileSync(SCRIPT, join(root, 'scripts', 'build-release.mjs'))

  const extDir = join(root, 'packages', 'extension')
  aged(join(extDir, 'package.json'), JSON.stringify({ name: '@say-again/extension', version: '9.9.9' }), 0)
  aged(join(root, 'packages', 'shared', 'dist', 'index.js'), 'export const contracts = 1\n', sharedAgeMs ?? ageMs)

  const outDir = join(extDir, '.output')
  if (bundle) {
    const bundleDir = join(outDir, 'chrome-mv3')
    aged(join(bundleDir, 'manifest.json'), MANIFEST_BODY, manifestAgeMs ?? ageMs)
    aged(join(bundleDir, 'background.js'), background, paymentFileAgeMs ?? ageMs)
    // Anything else this bundle should carry: an HTML page, a source map, an icon.
    for (const [rel, body] of Object.entries(extras)) aged(join(bundleDir, rel), body, ageMs)
    // The directory's own timestamp is checked too, and writing files into it just bumped it.
    const when = new Date(Date.now() - ageMs)
    utimesSync(bundleDir, when, when)
  } else {
    mkdirSync(outDir, { recursive: true })
  }
  // Written in order so that a later name in the list is also the newer file on disk — that is
  // how wxt writes the sources archive: same call, second, therefore newest.
  for (const name of zips) aged(join(outDir, name), 'PK', zipAgeMs ?? ageMs)

  return root
}

/** Run the copied script exactly as a person runs it, with the stub package manager in front. */
function runScript(root, { buildMs = 0, zipName = 'say-again-9.9.9-chrome.zip', skipZip = false } = {}) {
  const binDir = join(root, 'stub-bin')
  const log = join(root, 'pnpm-calls.log')
  writeStubPnpm(root, binDir)

  const run = spawnSync(process.execPath, [join(root, 'scripts', 'build-release.mjs')], {
    cwd: root,
    encoding: 'utf8',
    timeout: 60_000,
    env: {
      ...process.env,
      PATH: binDir + delimiter + process.env.PATH,
      FORCE_COLOR: '0',
      STUB_LOG: log,
      STUB_ROOT: root,
      STUB_BUILD_MS: String(buildMs),
      STUB_ZIP_NAME: zipName,
      STUB_SKIP_ZIP: skipZip ? '1' : '',
      STUB_MANIFEST: MANIFEST_BODY,
      STUB_BACKGROUND: BACKGROUND_BODY,
    },
  })

  return {
    status: run.status,
    output: `${run.stdout ?? ''}${run.stderr ?? ''}`,
    calls: existsSync(log) ? readFileSync(log, 'utf8').trim().split(/\r?\n/).filter(Boolean) : [],
  }
}

/**
 * Build a fake repo, run the script against it, clean up regardless of outcome.
 *
 * The retries are not superstition. `spawnSync`'s timeout kills the direct child only; if the
 * stub is ever made to sleep longer than that — which happens when a mutation run changes the
 * constant the sleep is derived from — the grandchild outlives the test still holding this
 * directory as its working directory, and Windows will not delete a directory somebody is
 * standing in. Two stub processes were found alive twenty minutes after such a run.
 */
function runAgainst({ buildMs, skipZip, ...options } = {}) {
  const root = makeFakeRepo(options)
  try {
    return runScript(root, { buildMs, skipZip, zipName: options.zips?.[0] })
  } finally {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}

// These are the tests that kill the two mutants the pure-function tests could not see:
// removing the `requireFresh` calls, and taking `startedAt` after the build steps.

test('a run whose build steps did nothing is refused, complete bundle or not', () => {
  const run = runAgainst({ ageMs: 18 * HOUR_MS })

  assert.equal(run.status, 1, `expected a refusal, got:\n${run.output}`)
  assert.match(run.output, /остался от прошлого запуска/)
  // The steps really did "succeed" — that is the point, and the operator is shown both halves.
  assert.match(run.output, /No projects matched the filters/)
  assert.match(run.output, /Проверь поле name/)
  assert.doesNotMatch(run.output, /ГОТОВО/)
})

test('a run whose artifacts are fresh is not refused on age', () => {
  const run = runAgainst({ ageMs: 0 })

  assert.equal(run.status, 0, `expected success, got:\n${run.output}`)
  assert.match(run.output, /ГОТОВО/)
})

// The other direction, and the one that decides WHERE the clock is read. A real run builds
// `shared` about a hundred seconds before anything looks at it, so the reference point has to
// be the moment the build steps STARTED. Take it after them instead — a change that deletes
// nothing and reads as a harmless reordering — and every honest build is refused for the crime
// of having taken time. Here the stub writes real artifacts and spends longer than the clock
// slack doing it, which is the smallest arrangement that can tell the two apart.
test('a build is not judged stale for having taken time', () => {
  // Derived from the constant so the two cannot drift, but capped: a mutation run that widens
  // the slack would otherwise leave a sleeping stub behind, holding its temp directory.
  const run = runAgainst({ ageMs: 18 * HOUR_MS, buildMs: Math.min(CLOCK_SLACK_MS + 500, 10_000) })

  assert.equal(run.status, 0, `an honest build must not be refused because of its own duration:\n${run.output}`)
  assert.match(run.output, /ГОТОВО/)
})

// In CI the workspace starts empty, so this — not the stale case — is the message the person
// who most needs the explanation actually reads.
test('an empty .output gets the full explanation, not a bare "no folder"', () => {
  const run = runAgainst({ bundle: false, zips: [] })

  assert.equal(run.status, 1)
  assert.match(run.output, /не появился/)
  assert.match(run.output, /Проверь поле name/, 'the CI reader needs the cause, not just the symptom')
})

test('a stale shared package stops the run before the extension is even built', () => {
  const run = runAgainst({ ageMs: 0, sharedAgeMs: 18 * HOUR_MS })

  assert.equal(run.status, 1, `expected a refusal, got:\n${run.output}`)
  assert.match(run.output, /shared/)
  // Stopped at the first step: the extension was never asked for. Renaming shared alone would
  // otherwise ship an extension carrying yesterday's contracts, with every other check green.
  assert.equal(run.calls.length, 1, `expected to stop after the shared step, saw: ${run.calls.join(' | ')}`)
})

// Defect 2 as behaviour rather than as a word count: `wxt zip` runs the same internalBuild()
// that is the whole body of `wxt build` (wxt/dist/core/zip.mjs vs core/build.mjs), so a
// separate build step compiled the extension twice — 155 s, then another 57 s.
// Each of the four freshness checks needs a scenario in which IT is the one that fires — a
// suite where one check always fires first proves only that one check exists. Each of the three
// below reddens when its own line is deleted, and no other.

test('a fresh shared package does not excuse a stale bundle', () => {
  const run = runAgainst({ ageMs: 18 * HOUR_MS, sharedAgeMs: 0 })

  assert.equal(run.status, 1, `expected a refusal, got:\n${run.output}`)
  assert.match(run.output, /manifest\.json/)
  assert.match(run.output, /остался от прошлого запуска/)
})

// Not a contrived state: WXT writes the manifest and Vite writes the code, at different stages
// of the same build. One arriving without the other is exactly what a half-run leaves behind.
test('a rewritten manifest does not vouch for the code beside it', () => {
  const run = runAgainst({ ageMs: 18 * HOUR_MS, sharedAgeMs: 0, manifestAgeMs: 0, paymentFileAgeMs: 18 * HOUR_MS })

  assert.equal(run.status, 1, `expected a refusal, got:\n${run.output}`)
  assert.match(run.output, /ссылкой на оплату/)
})

// The archive is the thing that physically travels to the store, so it gets its own question:
// here the bundle really was rebuilt and only the zip is left over from yesterday.
test('a rebuilt bundle does not vouch for yesterday’s archive', () => {
  const run = runAgainst({
    ageMs: 18 * HOUR_MS,
    zipAgeMs: 18 * HOUR_MS,
    buildMs: 50,
    skipZip: true,
  })

  assert.equal(run.status, 1, `expected a refusal, got:\n${run.output}`)
  assert.match(run.output, /zip для магазина/)
})

test('the extension is asked for exactly once, and it is the zip step', () => {
  const run = runAgainst({ ageMs: 0 })
  const extensionCalls = run.calls.filter((line) => line.includes('@say-again/extension'))

  assert.equal(run.calls.filter((line) => line.includes('@say-again/shared')).length, 1)
  assert.equal(extensionCalls.length, 1, `built more than once: ${run.calls.join(' | ')}`)
  assert.match(extensionCalls[0], /\bzip\b/)
})

// The sources archive is written second by the same call, so it wins any sort by time. Only
// the name tells them apart, and `zipSources` is on by default for firefox — an intent already
// present in packages/extension/wxt.config.ts via browser_specific_settings.gecko.
test('a sources archive is never mistaken for the store package', () => {
  const run = runAgainst({ ageMs: 0, zips: ['say-again-9.9.9-chrome.zip', 'say-again-9.9.9-sources.zip'] })

  assert.equal(run.status, 0, run.output)
  assert.match(run.output, /say-again-9\.9\.9-chrome\.zip/)
  assert.doesNotMatch(run.output, /файл {6}.*sources\.zip/, 'the sources archive must never be offered to the store')
})

// The comment above was written before any Firefox build existed — it named the sources archive
// as a hazard that "wxt zip does by default for firefox", reasoning from a `browser_specific_settings`
// key that no command had ever acted on. As of 2026-08-05 the commands exist (`pnpm --filter
// @say-again/extension zip:firefox`), so `.output` really does end up holding three archives at
// once, and the two below stop being a prediction. The Firefox pair is put in the fixture
// deliberately rather than argued about: the guarantee is that the NAME decides, and a name rule
// nobody exercises against the file it excludes is an assertion about a comment.
//
// What it would cost to be wrong: the Firefox add-on — a different name, a `gecko` block, an
// event-page background — uploaded to the Chrome Web Store as a Chrome release, or the project's
// own source code uploaded in its place.

test('a Firefox add-on beside the Chrome zip is never the one shown for the store', () => {
  const run = runAgainst({
    ageMs: 0,
    zips: ['say-again-9.9.9-chrome.zip', 'say-again-9.9.9-firefox.zip', 'say-again-9.9.9-sources.zip'],
  })

  assert.equal(run.status, 0, run.output)
  assert.match(run.output, /файл {6}.*-chrome\.zip/)
  assert.doesNotMatch(run.output, /файл {6}.*-firefox\.zip/, 'the Firefox add-on must never be offered to the Chrome store')
  assert.doesNotMatch(run.output, /файл {6}.*-sources\.zip/)
})

// The other half, and the likelier accident of the two: somebody debugging the Firefox target
// runs `zip:firefox` last, so the newest archives in the folder are both Firefox's. A rule that
// only avoids the wrong file when the right one is present is not a rule.
test('a folder holding only the Firefox pair stops the run and names the Chrome zip', () => {
  const run = runAgainst({ ageMs: 0, zips: ['say-again-9.9.9-firefox.zip', 'say-again-9.9.9-sources.zip'] })

  assert.equal(run.status, 1, run.output)
  assert.match(run.output, /-chrome\.zip/, 'a folder that visibly contains two zips needs the expected name spelled out')
})

// ── the forgotten tunnel, and how wide to look for it ────────────────────────
//
// A tunnel address that survives the build means every user's review player points at an
// address that died hours after somebody's manual test: cards open, there is no audio, and
// nothing reports it — the one feature whose entire point is listening (DD-27, T-65). The
// search used to read `.js` only, and the likeliest carrier of all walked straight past it:
// the review player IS an HTML page, and a tunnel exists on this project precisely because
// youtube.com will not frame localhost (DELIVERY.md §6.2).

test('a tunnel address surviving in an HTML page is caught', () => {
  const run = runAgainst({
    extras: { 'review-player.html': '<script src="https://abc-def.trycloudflare.com/player.js"></script>' },
  })

  assert.equal(run.status, 1, `an HTML carrier must not pass:\n${run.output}`)
  assert.match(run.output, /trycloudflare\.com/)
  assert.match(run.output, /review-player\.html/, 'the operator needs to be told which file')
})

test('a tunnel address in a source map is caught too', () => {
  const run = runAgainst({ extras: { 'background.js.map': '{"sources":["https://abc-def.trycloudflare.com/x.ts"]}' } })

  assert.equal(run.status, 1, run.output)
  assert.match(run.output, /background\.js\.map/)
})

// The direction that matters just as much: a refusal naming an icon would be a message nobody
// could act on. Binary files are decided by content — a NUL byte in the first 8 KB — and PNG
// puts NULs immediately after its signature, so the icons are recognised reliably.
test('an icon whose bytes happen to spell the address is not a finding', () => {
  const icon = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]),
    Buffer.from('IHDR trycloudflare.com'),
  ])
  const run = runAgainst({ extras: { 'icon/128.png': icon } })

  assert.equal(run.status, 0, `a binary file must be skipped, not read as text:\n${run.output}`)
  assert.match(run.output, /ГОТОВО/)
})

// The two searches are deliberately different widths, and this pins the narrow one so the
// asymmetry is not "tidied up" later. A payment link found only in markup would mean the
// bundle has no WORKING copy of it while the check still looked healthy.
test('a payment link present only in HTML is still a missing payment link', () => {
  const run = runAgainst({
    extras: { 'options.html': `<a href="${STRIPE_PAYMENT_LINK}">upgrade</a>` },
    background: 'const nothing = 1\n',
  })

  assert.equal(run.status, 1, run.output)
  assert.match(run.output, /нет ссылки на оплату/)
})

test('with only a sources archive present, the run stops and says which name it wanted', () => {
  const run = runAgainst({ ageMs: 0, zips: ['say-again-9.9.9-sources.zip'] })

  assert.equal(run.status, 1, run.output)
  assert.match(run.output, /-chrome\.zip/, 'a folder that visibly contains a zip needs the expected name spelled out')
})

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
//
// Asserted against what is PRINTED, not against the file's text. The first version of this
// test banned a phrase from the whole file, comments included, and immediately forced a
// comment explaining that very history to be reworded — a test dictating prose it was never
// meant to govern.
test('the closing instruction names the automated paths and the review boundary', () => {
  const printed = closingInstructions().join('\n')

  assert.match(printed, /pnpm release:upload/)
  assert.match(printed, /Run workflow/)
  // Why a human still presses Submit — cited, so the next reader can check the reasoning
  // instead of assuming somebody forgot to automate it.
  assert.match(printed, /DELIVERY\.md §6\.6/)
  assert.doesNotMatch(printed, /Developer Dashboard/, 'nobody should be sent to upload by hand')
})
