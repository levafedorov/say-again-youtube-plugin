#!/usr/bin/env node
// Tests for scripts/cws-upload.mjs — the store upload that must never submit for review.
//
//   node --test scripts/          (pnpm test:scripts)
//
// The upload path cannot be exercised for real by anyone but Lev: it needs a Chrome Web Store
// OAuth client, a refresh token and the item id. So everything below runs the whole scenario
// against a fake HTTP layer, which is enough to pin down the three things that would otherwise
// be untestable: WHERE the script goes, WHAT it says when something is wrong, and — the one
// that matters most — that it goes nowhere near the review-submission resource.
//
// That last guarantee is checked twice, statically and dynamically, because the credential
// cannot enforce it: the Chrome Web Store API has a single scope covering upload AND
// submission, so the token CI holds is physically able to submit this extension for review
// (docs/DELIVERY.md §6.6). Only this code keeps it from happening.
//
// The forbidden resource names are assembled from fragments on purpose, the way
// guard-git.test.mjs splits the word "commit": written out in full they would appear in the
// very files the static scan reads, and the test would fire on itself.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import * as cws from './cws-upload.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

const ITEM = 'abcdefghijklmnopqrstuvwxyzabcdef'
const FULL_ENV = {
  CWS_CLIENT_ID: 'client-id',
  CWS_CLIENT_SECRET: 'client-secret',
  CWS_REFRESH_TOKEN: 'refresh-token',
  CWS_ITEM_ID: ITEM,
}

// ── fake store ───────────────────────────────────────────────────────────────

const reply = ({ status = 200, body = {}, text } = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  text: async () => text ?? JSON.stringify(body),
})

/**
 * A fetch stand-in that answers the three real endpoints and records every call. `statuses`
 * is a queue: each fetchStatus takes the next one, the last one repeats.
 */
function fakeStore({ publisherId = 'me', itemId = ITEM, token, upload, statuses } = {}) {
  const calls = []
  const queue = [...(statuses ?? [{ body: { lastAsyncUploadState: 'SUCCESS' } }])]
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body })
    if (url === cws.OAUTH_TOKEN_URL) return reply(token ?? { body: { access_token: 'access-token', expires_in: 3600 } })
    if (url === cws.uploadUrl(publisherId, itemId)) return reply(upload ?? { body: { uploadState: 'SUCCESS' } })
    if (url === cws.statusUrl(publisherId, itemId)) return reply(queue.length > 1 ? queue.shift() : queue[0])
    throw new Error(`fake store received an unexpected URL: ${url}`)
  }
  return { calls, fetchImpl }
}

const forbidNetwork = () => async (url) => {
  throw new Error(`no network call was expected, got ${url}`)
}

/** A throwaway .output directory holding zips with controlled modification times. */
function zipDir(names = ['say-again-1.0.1-chrome.zip']) {
  const dir = mkdtempSync(join(tmpdir(), 'cws-upload-test-'))
  names.forEach((name, index) => {
    const path = join(dir, name)
    writeFileSync(path, `zip-bytes-of-${name}`)
    const when = new Date(Date.now() - (names.length - index) * 60_000)
    utimesSync(path, when, when)
  })
  return dir
}

/** Runs the script end to end with everything injected; returns exit code, log and calls. */
async function runScript({ env = FULL_ENV, argv = [], store = fakeStore(), outDir, readZip } = {}) {
  const lines = []
  const code = await cws.run({
    argv,
    env,
    fetchImpl: store.fetchImpl,
    outDir: outDir ?? zipDir(),
    readZip: readZip ?? (() => Buffer.from('zip-bytes')),
    sleep: async () => {},
    out: (line = '') => lines.push(line),
    pollAttempts: 5,
    pollIntervalMs: 1,
  })
  return { code, log: lines.join('\n'), calls: store.calls }
}

// ── credentials ──────────────────────────────────────────────────────────────

test('every missing credential is named, and an empty value counts as missing', () => {
  // GitHub Actions substitutes an unset secret as an empty string rather than omitting it,
  // so "" has to be treated as absent or the script would go to the store with a blank secret.
  let err
  try {
    cws.readCredentials({ ...FULL_ENV, CWS_CLIENT_SECRET: '', CWS_REFRESH_TOKEN: '   ' })
  } catch (thrown) {
    err = thrown
  }
  assert.ok(err instanceof cws.CwsError, 'missing credentials must raise a human-readable error')
  // The first line is the verdict; the rest of the message explains what each credential is,
  // so only the verdict may name the ones that are actually missing.
  const verdict = err.message.split('\n')[0]
  assert.match(verdict, /CWS_CLIENT_SECRET/)
  assert.match(verdict, /CWS_REFRESH_TOKEN/)
  assert.doesNotMatch(verdict, /CWS_CLIENT_ID\b/)
  assert.doesNotMatch(verdict, /CWS_ITEM_ID/)
})

test('the publisher defaults to me and is overridable without a code change', () => {
  assert.equal(cws.readCredentials(FULL_ENV).publisherId, 'me')
  assert.equal(cws.readCredentials({ ...FULL_ENV, CWS_PUBLISHER_ID: '' }).publisherId, 'me')
  assert.equal(cws.readCredentials({ ...FULL_ENV, CWS_PUBLISHER_ID: 'pub-42' }).publisherId, 'pub-42')
})

test('a missing credential fails the dry run without touching the network', async () => {
  const { code, log, calls } = await runScript({
    argv: ['--dry-run'],
    env: { ...FULL_ENV, CWS_ITEM_ID: '' },
    store: { calls: [], fetchImpl: forbidNetwork() },
  })
  assert.equal(code, 1)
  assert.equal(calls.length, 0)
  assert.match(log, /CWS_ITEM_ID/)
})

test('the dry run passes on credentials alone, before any zip exists', async () => {
  // This is what runs BEFORE the build step in the workflow, so a not-yet-built zip must not
  // fail it — otherwise the pre-build credential check could never pass on a fresh runner.
  const { code, log, calls } = await runScript({
    argv: ['--dry-run'],
    outDir: join(tmpdir(), 'cws-upload-test-nothing-here'),
    store: { calls: [], fetchImpl: forbidNetwork() },
  })
  assert.equal(code, 0)
  assert.equal(calls.length, 0)
  assert.match(log, /dry-run/)
})

// ── choosing the file ────────────────────────────────────────────────────────

test('the newest zip wins and non-zip files are ignored', () => {
  const dir = zipDir(['old-1.0.0-chrome.zip', 'new-1.0.1-chrome.zip'])
  writeFileSync(join(dir, 'notes.txt'), 'not a package')
  assert.equal(cws.newestZip(dir).name, 'new-1.0.1-chrome.zip')
  assert.equal(cws.newestZip(join(dir, 'does-not-exist')), null)
})

test('a real run with no zip names the build command instead of uploading', async () => {
  const { code, log, calls } = await runScript({
    outDir: join(tmpdir(), 'cws-upload-test-nothing-here'),
    store: { calls: [], fetchImpl: forbidNetwork() },
  })
  assert.equal(code, 1)
  assert.equal(calls.length, 0)
  assert.match(log, /release:extension/)
})

// ── the happy path ───────────────────────────────────────────────────────────

test('the package is staged in the draft and the draft state is printed', async () => {
  const store = fakeStore({
    statuses: [
      {
        body: {
          lastAsyncUploadState: 'SUCCESS',
          publishedItemRevisionStatus: 'PUBLISHED',
          submittedItemRevisionStatus: 'NO_SUBMISSION',
          takenDown: false,
          warned: false,
        },
      },
    ],
  })
  const { code, log, calls } = await runScript({ store, readZip: () => Buffer.from('PK-the-zip') })

  assert.equal(code, 0)

  // Exactly three endpoints, in this order, and nothing else.
  assert.deepEqual(
    calls.map((c) => `${c.method} ${c.url}`),
    [
      `POST ${cws.OAUTH_TOKEN_URL}`,
      `POST ${cws.uploadUrl('me', ITEM)}`,
      `GET ${cws.statusUrl('me', ITEM)}`,
    ],
  )

  // The zip travels as the raw body, with the access token from the exchange.
  const upload = calls[1]
  assert.equal(upload.body.toString(), 'PK-the-zip')
  assert.equal(upload.headers.authorization, 'Bearer access-token')
  assert.equal(upload.headers['content-type'], 'application/zip')

  // The refresh token is exchanged the documented way.
  assert.match(calls[0].body, /grant_type=refresh_token/)

  // Criterion: the log answers "did it land" without opening the dashboard.
  assert.match(log, /SUCCESS/)
  assert.match(log, /PUBLISHED/)
  assert.match(log, /NO_SUBMISSION/)
})

test('an in-progress upload is waited out rather than reported as done', async () => {
  const store = fakeStore({
    upload: { body: { uploadState: 'UPLOAD_IN_PROGRESS' } },
    statuses: [
      { body: { lastAsyncUploadState: 'IN_PROGRESS' } },
      { body: { lastAsyncUploadState: 'IN_PROGRESS' } },
      { body: { lastAsyncUploadState: 'SUCCESS' } },
    ],
  })
  const { code, calls } = await runScript({ store })
  assert.equal(code, 0)
  assert.equal(calls.filter((c) => c.url === cws.statusUrl('me', ITEM)).length, 3)
})

test('an upload the store never finishes processing fails instead of claiming success', async () => {
  const store = fakeStore({
    upload: { body: { uploadState: 'UPLOAD_IN_PROGRESS' } },
    statuses: [{ body: { lastAsyncUploadState: 'IN_PROGRESS' } }],
  })
  const { code, log } = await runScript({ store })
  assert.equal(code, 1)
  assert.match(log, /Developer Dashboard/)
})

test('anything that goes wrong AFTER the package landed says so, in both branches', async () => {
  // The expensive mistake this prevents: a red run whose text reads like a rejection, so the
  // obvious next move is pressing "Run workflow" again — which rebuilds the same version and is
  // refused as a duplicate. Two red runs, when the package landed on the first press.
  const statusBroke = await runScript({
    store: fakeStore({
      statuses: [{ status: 503, body: { error: { message: 'fetchStatus temporarily unavailable' } } }],
    }),
  })
  assert.equal(statusBroke.code, 1, 'an unconfirmed result stays red — it is not a proven success')
  assert.match(statusBroke.log, /fetchStatus temporarily unavailable/) // the store's own words survive
  assert.ok(statusBroke.log.includes(cws.ALREADY_STAGED_NOTE), 'the "do not re-run" advice is missing')

  const neverFinished = await runScript({
    store: fakeStore({
      upload: { body: { uploadState: 'UPLOAD_IN_PROGRESS' } },
      statuses: [{ body: { lastAsyncUploadState: 'IN_PROGRESS' } }],
    }),
  })
  assert.equal(neverFinished.code, 1)
  assert.ok(neverFinished.log.includes(cws.ALREADY_STAGED_NOTE), 'both branches must give the same advice')
})

test('the injectable dependencies are named in the signature, where a reader looks', () => {
  // Renaming one of these breaks a caller SILENTLY: the key becomes unknown, the default takes
  // over, and a test meaning to inject a fake fetch quietly reaches the network instead. This
  // turns that into a red test.
  const source = readFileSync(join(ROOT, 'scripts/cws-upload.mjs'), 'utf8')
  const start = source.indexOf('export async function run({')
  assert.ok(start > 0, 'run() must declare its dependencies in the signature, not inside the body')
  const signature = source.slice(start, source.indexOf('} = {}) {', start))
  for (const key of ['argv', 'env', 'fetchImpl', 'outDir', 'readZip', 'sleep', 'out', 'pollAttempts', 'pollIntervalMs']) {
    assert.match(signature, new RegExp(`\\b${key}\\s*=`), `run() no longer accepts "${key}"`)
  }
})

test('an unknown upload state is treated as unfinished, never as success', () => {
  assert.equal(cws.classifyUploadState('SUCCESS'), cws.UPLOAD_OK)
  assert.equal(cws.classifyUploadState('UPLOAD_IN_PROGRESS'), cws.UPLOAD_PENDING)
  assert.equal(cws.classifyUploadState('FAILURE'), cws.UPLOAD_FAILED)
  assert.equal(cws.classifyUploadState('NOT_FOUND'), cws.UPLOAD_FAILED)
  assert.equal(cws.classifyUploadState(undefined), cws.UPLOAD_PENDING)
  assert.equal(cws.classifyUploadState('SOMETHING_NEW_GOOGLE_INVENTED'), cws.UPLOAD_PENDING)
})

// ── failures, and whether the message names the fix ──────────────────────────

test('a version the store already has tells you which file to bump', async () => {
  const store = fakeStore({
    upload: {
      status: 400,
      body: {
        itemError: [
          {
            error_code: 'PKG_INVALID_VERSION_NUMBER',
            error_detail: 'Version number is the same as previous uploaded package.',
          },
        ],
      },
    },
  })
  const { code, log } = await runScript({ store })
  assert.equal(code, 1)
  assert.match(log, /packages\/extension\/package\.json/)
})

test('a dead refresh token is reported as a sign-in problem, not as a store rejection', async () => {
  const store = fakeStore({
    token: { status: 400, body: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } },
  })
  const { code, log, calls } = await runScript({ store })
  assert.equal(code, 1)
  assert.equal(calls.length, 1) // nothing was sent to the store at all
  assert.match(log, /CWS_REFRESH_TOKEN/)
})

test('a wrong item id names both the item id and the publisher override', async () => {
  const store = fakeStore({ upload: { status: 404, body: { error: { message: 'Item not found' } } } })
  const { code, log } = await runScript({ store })
  assert.equal(code, 1)
  assert.match(log, /CWS_ITEM_ID/)
  assert.match(log, /CWS_PUBLISHER_ID/)
})

test('a rejection by the store is reported as a rejection, with its own words', async () => {
  const store = fakeStore({ upload: { status: 403, body: { error: { message: 'The caller does not have permission' } } } })
  const { code, log } = await runScript({ store })
  assert.equal(code, 1)
  assert.match(log, /does not have permission/)
})

test('a network failure reads as a network failure, not as a TypeError', async () => {
  const store = {
    calls: [],
    fetchImpl: async () => {
      throw new TypeError('fetch failed')
    },
  }
  const { code, log } = await runScript({ store })
  assert.equal(code, 1)
  assert.match(log, /oauth2\.googleapis\.com/)
})

test('an argument the script does not know is refused instead of ignored', async () => {
  const { code, calls } = await runScript({
    argv: ['--send-it'],
    store: { calls: [], fetchImpl: forbidNetwork() },
  })
  assert.equal(code, 1)
  assert.equal(calls.length, 0)
})

// ── the guarantee: this repository cannot submit for review ──────────────────

// Assembled from fragments so this file's own text cannot trip the scan below.
const SUBMIT_RESOURCE = `:${'pub'}${'lish'}`
const WITHDRAW_RESOURCE = `:${'cancel'}${'Submission'}`

/** Every tracked-or-new source file that could plausibly make an HTTP call. */
function sourceFiles() {
  const listed = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  })
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .filter((file) => /\.(mjs|cjs|js|ts|tsx|vue|yml|yaml|json|sh)$/.test(file))
    .filter((file) => !file.includes('node_modules/'))
    .filter((file) => existsSync(join(ROOT, file)))

  // Guard against the scan silently reading nothing — a vacuous pass would be worse than
  // no test, because it would look like the guarantee is being checked.
  assert.ok(listed.length > 50, `expected the repository source listing to be substantial, got ${listed.length}`)
  assert.ok(listed.includes('scripts/cws-upload.mjs'), 'the upload script itself must be in the scanned set')
  assert.ok(
    listed.includes('.github/workflows/release-extension.yml'),
    'the release workflow must be in the scanned set',
  )
  return listed
}

test('no source file in the repository mentions the review-submission resource', () => {
  const hits = []
  for (const file of sourceFiles()) {
    const body = readFileSync(join(ROOT, file), 'utf8')
    for (const needle of [SUBMIT_RESOURCE, WITHDRAW_RESOURCE]) {
      if (body.includes(needle)) hits.push(`${file} contains ${needle}`)
    }
  }
  assert.deepEqual(
    hits,
    [],
    'Submission is Lev\'s, by hand. The store credential CI holds is able to submit for review, ' +
      'so nothing but this repository prevents it — see docs/DELIVERY.md §6.6 before changing this.',
  )
})

test('the upload script addresses exactly two resources, and neither one submits', async () => {
  assert.ok(cws.uploadUrl('me', ITEM).endsWith(':upload'))
  assert.ok(cws.statusUrl('me', ITEM).endsWith(':fetchStatus'))

  // Dynamic half: a URL assembled at runtime would slip past a source scan, so the happy path
  // is replayed and every address it actually used is checked.
  const store = fakeStore()
  const { calls } = await runScript({ store })
  assert.ok(calls.length > 0)
  for (const { url } of calls) {
    // Not a plain "publi" check: the item path legitimately contains /publishers/.
    assert.ok(!url.includes(SUBMIT_RESOURCE), `the script must never call ${url}`)
    assert.ok(!url.includes(WITHDRAW_RESOURCE), `the script must never call ${url}`)
    assert.ok(
      url === cws.OAUTH_TOKEN_URL || url === cws.uploadUrl('me', ITEM) || url === cws.statusUrl('me', ITEM),
      `unexpected address: ${url}`,
    )
  }
})

// ── the wiring around the script ─────────────────────────────────────────────

test('the release workflow runs on the button only, and checks credentials before building', () => {
  const yaml = readFileSync(join(ROOT, '.github/workflows/release-extension.yml'), 'utf8')

  // `on:` must carry workflow_dispatch and nothing else — a push trigger would turn the
  // release into something that happens by itself.
  const triggers = yaml.slice(yaml.indexOf('\non:')).split('\njobs:')[0]
  assert.match(triggers, /workflow_dispatch/)
  assert.doesNotMatch(triggers, /\n {2}(push|pull_request|schedule|release):/)

  // Criterion: a missing credential must fail before minutes of compiling, which is a
  // property of the step ORDER and can only be checked here.
  const check = yaml.indexOf('release:upload --dry-run')
  const build = yaml.indexOf('run: pnpm release:extension')
  const upload = yaml.lastIndexOf('run: pnpm release:upload')
  assert.ok(check > 0 && build > 0 && upload > 0, 'all three steps must be present')
  assert.ok(check < build, 'the credential check must come before the build')
  assert.ok(build < upload, 'the upload must come after the build')
})

test('the root package.json exposes the upload and the script tests', () => {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  assert.equal(pkg.scripts['release:upload'], 'node scripts/cws-upload.mjs')

  // A glob, not a bare directory: node --test treats every positional argument as a glob
  // pattern (nodejs.org/docs/latest-v24.x/api/test.html), so `node --test scripts/` tries to
  // execute the directory itself as a test file and fails without running anything —
  // verified on node v24.4.1. The pattern below is what actually collects this file.
  const command = pkg.scripts['test:scripts']
  assert.match(command, /^node --test /)
  assert.match(command, /scripts\/\*\*\/\*\.test\.mjs/)
})
