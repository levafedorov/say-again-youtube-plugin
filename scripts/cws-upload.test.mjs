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
import { createServer } from 'node:http'
import { existsSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateRawSync } from 'node:zlib'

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
    calls.push({ url, ...init, method: init.method ?? 'GET', headers: init.headers ?? {} })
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

// ── real archives ────────────────────────────────────────────────────────────
// The fixtures are REAL zip files, not text named .zip. The script now refuses to upload an
// archive whose manifest does not look like a production build, and reading manifest.json out
// of the archive is the only way to tell a release build from a debug one — wxt gives both the
// same file name.

/** A valid zip, in memory. `deflate` exercises the compressed path, the default the stored one. */
function zipOf(entries, { deflate = false } = {}) {
  const locals = []
  const central = []
  let offset = 0
  for (const { name, data } of entries) {
    const nameBytes = Buffer.from(name, 'utf8')
    const body = deflate ? deflateRawSync(data) : data
    const method = deflate ? 8 : 0

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(method, 8)
    local.writeUInt32LE(crc32(data), 14)
    local.writeUInt32LE(body.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBytes.length, 26)
    locals.push(local, nameBytes, body)

    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt16LE(20, 4)
    entry.writeUInt16LE(20, 6)
    entry.writeUInt16LE(method, 10)
    entry.writeUInt32LE(crc32(data), 16)
    entry.writeUInt32LE(body.length, 20)
    entry.writeUInt32LE(data.length, 24)
    entry.writeUInt16LE(nameBytes.length, 28)
    entry.writeUInt32LE(offset, 42)
    central.push(entry, nameBytes)

    offset += local.length + nameBytes.length + body.length
  }
  const localPart = Buffer.concat(locals)
  const centralPart = Buffer.concat(central)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralPart.length, 12)
  eocd.writeUInt32LE(localPart.length, 16)
  return Buffer.concat([localPart, centralPart, eocd])
}

const TUNNEL_URL = 'https://random-words.trycloudflare.com/review-player.html'

/**
 * What `pnpm release:extension` produces, shaped like the real thing: code, the review-player
 * page, a source map and an icon. The backend origin and the payment link are both required,
 * and the link is the more expensive of the two to lose, because its absence is invisible.
 *
 * `tunnelIn` decides which file carries a stale tunnel address. The page is the likeliest
 * carrier in real life — the relay IS an HTML page, and the tunnel exists to test it — and it
 * is exactly what a JS-only scan could not see.
 */
function releaseZip({
  version = '1.0.2',
  origins = ['https://api.say-again.app/*'],
  paymentLink = 'https://buy.stripe.com/5kQbJ1eOLb4u8omfvf4Rq00',
  tunnelIn = null, // null | 'js' | 'html' | 'map' | 'png'
  deflate = false,
} = {}) {
  const manifest = { manifest_version: 3, name: 'Say Again', version, host_permissions: origins }
  const relay = (where) => (tunnelIn === where ? TUNNEL_URL : 'https://api.say-again.app/review-player.html')
  const code = [
    '// pretend bundle',
    paymentLink ? `const upgrade = "${paymentLink}"` : 'const upgrade = ""',
    `const relay = "${relay('js')}"`,
  ].join('\n')
  const page = `<!doctype html><title>review</title><script src="${relay('html')}"></script>`
  const sourceMap = JSON.stringify({ version: 3, sources: [`${relay('map')}/src.ts`] })
  // A genuine binary entry: PNG magic, which carries NUL bytes in its very header, followed by
  // bytes spelling the needle — so "binaries are skipped" is exercised, not assumed.
  const icon = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]),
    Buffer.from(tunnelIn === 'png' ? TUNNEL_URL : 'IHDR-and-pixels'),
  ])
  return zipOf(
    [
      { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)) },
      { name: 'chunks/background-a1b2c3.js', data: Buffer.from(code) },
      { name: 'review-player.html', data: Buffer.from(page) },
      { name: 'chunks/background-a1b2c3.js.map', data: Buffer.from(sourceMap) },
      { name: 'icon/128.png', data: icon },
    ],
    { deflate },
  )
}

/** What a week-night debug build produces — same file name, different insides. */
const debugZip = () => releaseZip({ origins: ['http://localhost:3000/*'] })

/** A throwaway .output directory holding real zips with controlled modification times. */
function zipDir(names = ['say-again-1.0.1-chrome.zip'], contents = null) {
  const dir = mkdtempSync(join(tmpdir(), 'cws-upload-test-'))
  names.forEach((name, index) => {
    const path = join(dir, name)
    writeFileSync(path, contents?.[index] ?? releaseZip())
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
    readZip: readZip ?? ((path) => readFileSync(path)),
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

test('a sources archive written last does not win the newest-file race', async () => {
  // wxt writes {{name}}-{{version}}-sources.zip SECOND, in the same call, whenever zipSources
  // is on — the default for firefox and opera, and wxt.config.ts already carries
  // browser_specific_settings.gecko. So the day a Firefox build is added, "newest by mtime"
  // would pick the sources archive and upload the project's SOURCE CODE to the store.
  //
  // The sources fixture here is deliberately a VALID, inspectable archive that sails through
  // every content check. Choosing the right file must be the NAME's doing: relying on a real
  // sources zip having no manifest.json is luck, and luck runs out.
  const chromeArchive = releaseZip({ version: '1.0.2' })
  const sourcesArchive = releaseZip({ version: '9.9.9' })
  const dir = zipDir(
    ['say-againextension-1.0.2-chrome.zip', 'say-againextension-1.0.2-sources.zip'],
    [chromeArchive, sourcesArchive],
  )

  // zipDir ages files oldest-first, so the sources archive is the newer of the two.
  assert.equal(cws.newestZip(dir).name, 'say-againextension-1.0.2-chrome.zip')

  const store = fakeStore()
  const { code, log, calls } = await runScript({ store, outDir: dir })
  assert.equal(code, 0)
  assert.ok(Buffer.from(calls[1].body).equals(chromeArchive), 'the CHROME archive must be what travels')
  assert.match(log, /1\.0\.2/)
  assert.doesNotMatch(log, /9\.9\.9/)
})

// The comment above says "the day a Firefox build is added". That day is 2026-08-05: the repo now
// has `zip:firefox`, and `.output` really can hold three archives at once — the Chrome package, the
// Firefox add-on, and the sources archive AMO requires. So the two tests below replace a prediction
// with a fixture that contains the excluded files.
//
// All three fixtures are VALID, inspectable archives that pass every content check, for the same
// reason the sources one is: the choice must be the NAME's doing. Relying on the Firefox add-on
// being rejected later for its `gecko` block, or on a sources archive having no manifest.json, is
// luck — and the failure luck buys is a Firefox add-on published on the Chrome Web Store, where the
// background is an event page Chrome cannot run at all.

test('a Firefox add-on in the same folder is never what travels to the Chrome store', async () => {
  const chromeArchive = releaseZip({ version: '1.0.2' })
  const firefoxArchive = releaseZip({ version: '2.2.2' })
  const sourcesArchive = releaseZip({ version: '9.9.9' })
  // zipDir ages files oldest-first, so the Chrome package is the OLDEST of the three — which is
  // exactly the order `pnpm zip && pnpm zip:firefox` leaves behind, and the order in which
  // "newest by mtime" picks the wrong file twice over.
  const dir = zipDir(
    [
      'say-againextension-1.0.2-chrome.zip',
      'say-againextension-2.2.2-firefox.zip',
      'say-againextension-9.9.9-sources.zip',
    ],
    [chromeArchive, firefoxArchive, sourcesArchive],
  )

  assert.equal(cws.newestZip(dir).name, 'say-againextension-1.0.2-chrome.zip')

  const store = fakeStore()
  const { code, log, calls } = await runScript({ store, outDir: dir })
  assert.equal(code, 0)
  assert.ok(Buffer.from(calls[1].body).equals(chromeArchive), 'the CHROME archive must be what travels')
  assert.match(log, /1\.0\.2/)
  assert.doesNotMatch(log, /2\.2\.2/, 'the Firefox add-on must not even be mentioned as the package')
  assert.doesNotMatch(log, /9\.9\.9/)
})

test('a folder holding only the Firefox pair uploads nothing and says which name it wanted', async () => {
  // The realistic shape: the last thing anyone ran in that folder was `zip:firefox`, so both
  // archives present are Firefox's. Nothing may be sent — not even the token exchange.
  const { code, log, calls } = await runScript({
    store: { calls: [], fetchImpl: forbidNetwork() },
    outDir: zipDir(
      ['say-againextension-1.0.2-firefox.zip', 'say-againextension-1.0.2-sources.zip'],
      [releaseZip(), releaseZip()],
    ),
  })
  assert.equal(code, 1)
  assert.equal(calls.length, 0)
  assert.match(log, /-chrome\.zip/)
})

test('a folder holding only a sources archive says which name it wanted', async () => {
  const { code, log, calls } = await runScript({
    store: { calls: [], fetchImpl: forbidNetwork() },
    outDir: zipDir(['say-againextension-1.0.2-sources.zip'], [releaseZip()]),
  })
  assert.equal(code, 1)
  assert.equal(calls.length, 0)
  // Otherwise the reader stares at a folder that visibly contains a zip and cannot see the point.
  assert.match(log, /-chrome\.zip/)
  assert.match(log, /sources/)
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
  const archive = releaseZip({ version: '1.0.2' })
  const { code, log, calls } = await runScript({ store, readZip: () => archive })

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

  // The zip travels as the raw body, byte for byte, with the access token from the exchange.
  const upload = calls[1]
  assert.ok(Buffer.from(upload.body).equals(archive), 'the archive must travel unmodified')
  assert.equal(upload.headers.authorization, 'Bearer access-token')
  assert.equal(upload.headers['content-type'], 'application/zip')

  // The version inside the archive is reported, so the log says WHICH package landed.
  assert.match(log, /1\.0\.2/)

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

// ── the store accepting the FILE is not the store accepting the PACKAGE ──────

test('a SUCCESS upload with the package still processing is waited out, not called done', async () => {
  // Upload and processing are two events — which is why lastAsyncUploadState exists as its own
  // field. Treating "the file arrived" as "the package is good" is how the log comes to say
  // ГОТОВО about a package that failed to process; Lev believes it, presses Submit for Review,
  // and the PREVIOUS package goes to review.
  const store = fakeStore({
    upload: { body: { uploadState: 'SUCCESS' } },
    statuses: [
      { body: { lastAsyncUploadState: 'IN_PROGRESS' } },
      { body: { lastAsyncUploadState: 'IN_PROGRESS' } },
      { body: { lastAsyncUploadState: 'SUCCESS', publishedItemRevisionStatus: 'PUBLISHED' } },
    ],
  })
  const { code, log, calls } = await runScript({ store })
  assert.equal(code, 0)
  assert.equal(calls.filter((c) => c.url === cws.statusUrl('me', ITEM)).length, 3, 'it must keep asking')
  assert.match(log, /ГОТОВО/)
})

test('a SUCCESS upload whose package never finishes processing does NOT report success', async () => {
  const store = fakeStore({
    upload: { body: { uploadState: 'SUCCESS' } },
    statuses: [{ body: { lastAsyncUploadState: 'IN_PROGRESS' } }],
  })
  const { code, log } = await runScript({ store })
  assert.equal(code, 1)
  assert.doesNotMatch(log, /ГОТОВО/)
  assert.ok(log.includes(cws.ALREADY_STAGED_NOTE))
})

test('a status answer carrying no facts at all is not success', async () => {
  // Every report line would read «(не сказано)». A report that saves a dashboard visit must
  // not be allowed to contain nothing and still read as success.
  const store = fakeStore({ upload: { body: { uploadState: 'SUCCESS' } }, statuses: [{ body: {} }] })
  const { code, log } = await runScript({ store })
  assert.equal(code, 1)
  assert.doesNotMatch(log, /ГОТОВО/)
})

test('a package the store fails to process is a failure, and says the version is spent', async () => {
  const store = fakeStore({
    upload: { body: { uploadState: 'SUCCESS' } },
    statuses: [{ body: { lastAsyncUploadState: 'FAILURE' } }],
  })
  const { code, log } = await runScript({ store })
  assert.equal(code, 1)
  assert.doesNotMatch(log, /ГОТОВО/)
  assert.match(log, /version/) // bump it: the store has spent this one
})

// ── a debug build must never reach the store ─────────────────────────────────

test('the archive is judged by its manifest, not by its name', () => {
  const good = cws.inspectArchive(releaseZip({ version: '1.2.3' }))
  assert.equal(good.version, '1.2.3')
  assert.deepEqual(good.origins, ['https://api.say-again.app'])

  // Deflated entries are read too — wxt compresses, and a reader that only handled stored
  // entries would pass every real archive straight through unchecked.
  assert.equal(cws.inspectArchive(releaseZip({ version: '9.9.9', deflate: true })).version, '9.9.9')

  const refuses = (bytes, why) => {
    let err
    try {
      cws.inspectArchive(bytes)
    } catch (thrown) {
      err = thrown
    }
    assert.ok(err instanceof cws.CwsError, `should have refused: ${why}`)
    return err.message
  }

  // The manifest is only one of the three questions. A bundle can carry a perfectly genuine
  // production origin and still be unshippable — and the money case is exactly that one.
  assert.match(refuses(releaseZip({ paymentLink: null }), 'no payment link in any JS'), /buy\.stripe\.com/)
  assert.equal(cws.inspectArchive(releaseZip()).paymentLinkIn, 'chunks/background-a1b2c3.js')

  // A tunnel address is refused wherever text can hide it — the HTML page most of all, since
  // the review player IS a page and the tunnel exists to test it.
  assert.match(refuses(releaseZip({ tunnelIn: 'js' }), 'tunnel in the code'), /background-a1b2c3\.js/)
  assert.match(refuses(releaseZip({ tunnelIn: 'html' }), 'tunnel in the relay page'), /review-player\.html/)
  assert.match(refuses(releaseZip({ tunnelIn: 'map' }), 'tunnel in a source map'), /\.js\.map/)

  // …but not where only bytes can: a match inside a PNG is not evidence, and a refusal naming
  // an icon would be nonsense. Binary entries are skipped by content, not by extension.
  assert.equal(cws.inspectArchive(releaseZip({ tunnelIn: 'png' })).version, '1.0.2')

  assert.match(refuses(debugZip(), 'localhost'), /localhost/)
  assert.match(refuses(releaseZip({ origins: ['https://prod-backend-not-configured.invalid/*'] }), 'placeholder'), /invalid/)
  assert.match(refuses(releaseZip({ origins: ['https://foo.trycloudflare.com/*'] }), 'tunnel'), /trycloudflare/)
  refuses(releaseZip({ origins: [] }), 'no backend origin at all')
  refuses(zipOf([{ name: 'readme.txt', data: Buffer.from('hi') }]), 'no manifest inside')
  refuses(Buffer.from('this is not a zip at all'), 'not an archive')
})

test('a damaged archive explains itself instead of handing over a zlib stack', () => {
  // A readable catalogue with an unreadable entry inside it: the failure happens during the
  // READ, which used to escape the try/catch and surface as
  // "непредвиденный сбой скрипта загрузки: unexpected end of file  at Zlib.zlibOnError".
  const corrupted = releaseZip({ deflate: true })
  const marker = corrupted.indexOf(Buffer.from('manifest.json'))
  corrupted.fill(0xff, marker + 20, marker + 40) // wreck the compressed payload, keep the catalogue

  let err
  try {
    cws.inspectArchive(corrupted)
  } catch (thrown) {
    err = thrown
  }
  assert.ok(err instanceof cws.CwsError, 'a corrupt archive must be a named refusal, not a crash')
  assert.match(err.message, /не читается как zip/)
  assert.match(err.message, /release:extension/)
  assert.doesNotMatch(err.message, /at Zlib|node:zlib/)
})

test('inflation is bounded, so a hostile or broken entry cannot eat the machine', () => {
  // The ceiling is what makes an overflow an ordinary error — which the wrapper above then
  // turns into human text rather than an OOM with no message at all.
  assert.equal(cws.MAX_ENTRY_BYTES, 64 * 1024 * 1024)
  const source = readFileSync(join(ROOT, 'scripts/cws-upload.mjs'), 'utf8')
  assert.match(source, /inflateRawSync\(raw, \{ maxOutputLength: MAX_ENTRY_BYTES \}\)/)
})

test('a debug zip in .output is refused before anything is sent', async () => {
  const store = { calls: [], fetchImpl: forbidNetwork() }
  const { code, log, calls } = await runScript({
    store,
    outDir: zipDir(['say-againextension-1.0.2-chrome.zip'], [debugZip()]),
  })
  assert.equal(code, 1)
  assert.equal(calls.length, 0, 'nothing may be sent — not even the token exchange')
  assert.match(log, /localhost/)
  assert.match(log, /release:extension/)
})

test('a bundle with a real production origin but no payment link is stopped before the network', async () => {
  // The flow this closes: someone builds by hand with WXT_BACKEND_URL set but not the payment
  // link. host_permissions look perfect, so nothing before this refuses it; the store publishes
  // it, and every installed user's Upgrade button starts answering "temporarily unavailable".
  const store = { calls: [], fetchImpl: forbidNetwork() }
  const { code, log, calls } = await runScript({
    store,
    outDir: zipDir(['say-againextension-1.0.2-chrome.zip'], [releaseZip({ paymentLink: null })]),
  })
  assert.equal(code, 1)
  assert.equal(calls.length, 0, 'nothing may be sent — not even the token exchange')
  assert.match(log, /buy\.stripe\.com/)
  assert.match(log, /release:extension/)
})

test('a stale tunnel address surviving inside the code is stopped before the network', async () => {
  const store = { calls: [], fetchImpl: forbidNetwork() }
  const { code, log, calls } = await runScript({
    store,
    outDir: zipDir(['say-againextension-1.0.2-chrome.zip'], [releaseZip({ tunnelIn: 'js' })]),
  })
  assert.equal(code, 1)
  assert.equal(calls.length, 0)
  assert.match(log, /trycloudflare/)
})

test('a stale tunnel in the review-player PAGE is stopped too, and nothing is sent', async () => {
  // The realistic one. Lev tests review audio through a tunnel, builds a release later; the
  // manifest is production and every .js is clean, so a JS-only scan passes it. The store
  // publishes it, and from then on every user's cards point at an address that died hours
  // after that test: the player does not load, there is NO AUDIO, and nothing reports it.
  const store = { calls: [], fetchImpl: forbidNetwork() }
  const { code, log, calls } = await runScript({
    store,
    outDir: zipDir(['say-againextension-1.0.2-chrome.zip'], [releaseZip({ tunnelIn: 'html' })]),
  })
  assert.equal(code, 1)
  assert.equal(calls.length, 0, 'nothing may be sent — not even the token exchange')
  assert.match(log, /review-player\.html/)
  assert.match(log, /trycloudflare/)
})

test('the newest zip being a debug build is caught even with a release build beside it', async () => {
  // The exact scenario: Lev built a release zip on Monday and a debug zip on Thursday. They
  // have the same name shape and sit side by side; the newest wins, and the newest is wrong.
  // Both are named the way wxt names them — nothing in the name says which is which.
  const dir = zipDir(
    ['say-againextension-1.0.2-chrome.zip', 'say-againextension-1.1.0-chrome.zip'],
    [releaseZip({ version: '1.0.2' }), debugZip()],
  )
  const { code, log } = await runScript({ store: { calls: [], fetchImpl: forbidNetwork() }, outDir: dir })
  assert.equal(code, 1)
  assert.match(log, /localhost/)
})

// ── the token must not wander, and must not be printed ───────────────────────

test('requests refuse redirects and carry a timeout', async () => {
  const store = fakeStore()
  await runScript({ store })
  for (const call of store.calls) {
    assert.equal(call.redirect, 'error', 'a followed redirect would carry the token elsewhere')
    assert.ok(call.signal instanceof AbortSignal, 'a hung request must not hang the job')
  }
})

test('a real 302 is not followed, and the token does not travel with it', async () => {
  // The proof that matters is against a real server: `fetch` follows redirects by default AND
  // re-sends Authorization on a same-host hop, which would mean an authorised request to a URL
  // that appears in no source file — exactly what the "never submits" scan cannot see.
  const arrivals = []
  const server = createServer((req, res) => {
    arrivals.push({ url: req.url, auth: req.headers.authorization })
    if (req.url === '/token') {
      res.setHeader('content-type', 'application/json')
      return res.end(JSON.stringify({ access_token: 'access-token', expires_in: 3600 }))
    }
    if (req.url.includes('elsewhere')) {
      res.setHeader('content-type', 'application/json')
      return res.end(JSON.stringify({ uploadState: 'SUCCESS' }))
    }
    res.writeHead(302, { location: '/elsewhere' })
    res.end()
  })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  const base = `http://127.0.0.1:${server.address().port}`

  const calls = []
  const store = {
    calls,
    // Real fetch, only the host swapped: redirect/signal are set by the script, not by us.
    fetchImpl: (url, init) => {
      calls.push({ url, ...init })
      return fetch(base + new URL(url).pathname, init)
    },
  }
  const { code, log } = await runScript({ store })
  server.close()

  assert.equal(code, 1, 'a redirect means we are not talking to who we think')
  assert.match(log, /перенаправлен/)
  assert.deepEqual(
    arrivals.filter((a) => a.url.includes('elsewhere')),
    [],
    'the redirect target must never be reached, with or without the token',
  )
})

test('the access token is masked in CI and never printed by a hostile response body', async () => {
  // GitHub masks only the literal values of ITS OWN secrets. The access token is minted at
  // runtime, so nothing masks it unless we ask.
  const echoing = fakeStore({
    upload: {
      status: 502,
      text: 'Proxy error. Request headers were: {"authorization":"Bearer access-token","host":"x"}',
    },
  })
  const inCi = await runScript({ store: echoing, env: { ...FULL_ENV, GITHUB_ACTIONS: 'true' } })

  assert.equal(inCi.code, 1)
  assert.ok(inCi.log.includes('::add-mask::access-token'), 'CI must be told to mask the minted token')
  // The mask directive is the ONLY place the token may appear; the echoed body must be cleaned.
  assert.doesNotMatch(inCi.log.replace('::add-mask::access-token', ''), /Bearer access-token/)
  assert.match(inCi.log, /Bearer «скрыт»/)

  const local = await runScript({ store: fakeStore(), env: FULL_ENV })
  assert.doesNotMatch(local.log, /add-mask/, 'the directive is meaningless noise outside CI')
})

test('redactSecrets removes tokens wherever they hide', () => {
  assert.match(cws.redactSecrets('authorization: Bearer ya29.abc-DEF_123'), /Bearer «скрыт»/)
  assert.doesNotMatch(cws.redactSecrets('{"access_token":"ya29.secret"}'), /ya29\.secret/)
  assert.doesNotMatch(cws.redactSecrets('{"refresh_token":"1//refresh"}'), /1\/\/refresh/)
})

test('the minted token is redacted by VALUE, in whatever shape it comes back', async () => {
  // Shape-matching is always one leak behind: the token also arrives as ?access_token=…, as a
  // bare Authorization header, as {"token":…}, or loose in an HTML error page. GitHub solves
  // this by knowing the string, not its shape — so we keep the string too. In CI ::add-mask::
  // already covers this; what this closes is a LOCAL run, where nothing masks anything.
  const token = 'ya29.a0AfB_secretvalue-1234'
  const echo = [
    `<html>upstream said GET /v2/items?access_token=${token}&alt=json failed;`,
    `headers were {"authorization":"${token}","x-retry":"1"} and the raw token ${token}`,
    '</html>',
  ].join(' ')

  const store = fakeStore({
    token: { body: { access_token: token, expires_in: 3600 } },
    upload: { status: 502, text: echo },
  })
  const { code, log } = await runScript({ store, env: FULL_ENV }) // no GITHUB_ACTIONS: local run

  assert.equal(code, 1)
  assert.ok(!log.includes(token), `the token survived in the log:\n${log}`)
  assert.match(log, /«скрыт»/)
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

// The store has TWO APIs, and they spell the submission action differently:
//
//   • v2   — the action follows a COLON at the end of the item resource;
//   • v1.1 — the action is a separate PATH SEGMENT after the item id, under the older
//            base path, which carries a version number of its own.
//
// (Spelled out in prose rather than shown: writing either URL here verbatim would make this
// file trip its own scan — which is exactly what happened on the first attempt.)
//
// Only matching the v2 form would make this a guarantee that catches people who read the
// CURRENT docs. v1.1 is older, far more of the internet documents it, and Google has announced
// no sunset (docs/DELIVERY.md §6.6). Someone adding store work next year is at least as likely
// to land on the path form — and a scan that misses it goes green while the guarantee stops
// holding, with nothing anywhere saying so.
//
// The needles are assembled from fragments so this file's own text cannot trip the scan.
const ACTION = `${'pub'}${'lish'}`
const FORBIDDEN = [
  { what: `v2 ${ACTION}`, re: new RegExp(`:${ACTION}`) },
  // Negative lookahead: our own URLs legitimately contain `/publishers/`, which starts the
  // same way and must not be mistaken for the v1.1 action.
  { what: `v1.1 ${ACTION}`, re: new RegExp(`/${ACTION}(?!ers)`) },
  { what: 'cancelSubmission', re: new RegExp(`:${'cancel'}${'Submission'}`) },
  // The old API's base path: reaching for v1.1 at all is the moment to stop and think.
  { what: 'v1.1 base path', re: /chromewebstore\/v1/ },
]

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

test('no source file in the repository mentions the review-submission resource, in either API', () => {
  const hits = []
  for (const file of sourceFiles()) {
    const body = readFileSync(join(ROOT, file), 'utf8')
    for (const { what, re } of FORBIDDEN) {
      if (re.test(body)) hits.push(`${file} contains the ${what} form`)
    }
  }
  assert.deepEqual(
    hits,
    [],
    "Submission is Lev's, by hand. The store credential CI holds is able to submit for review, " +
      'so nothing but this repository prevents it — see docs/DELIVERY.md §6.6 before changing this. ' +
      'Both spellings are checked because the store has two APIs, v2 and v1.1, and a guarantee ' +
      'that only catches people who read the current docs is not a guarantee.',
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
    // Every forbidden spelling, not just the v2 one — and note the v1.1 needle carries a
    // negative lookahead, because the item path legitimately contains /publishers/.
    for (const { what, re } of FORBIDDEN) {
      assert.ok(!re.test(url), `the script must never call ${url} (${what} form)`)
    }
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

  // The credentials belong to the two steps that use them. A job-level `env:` would hand this
  // token — which can submit the extension for review — to `pnpm install`, and with it to the
  // install scripts of every third-party package in the tree.
  const jobHeader = yaml.slice(yaml.indexOf('\njobs:'), yaml.indexOf('    steps:'))
  assert.doesNotMatch(jobHeader, /CWS_/, 'store credentials must not be declared at job level')
  assert.equal((yaml.match(/CWS_REFRESH_TOKEN:/g) ?? []).length, 2, 'exactly the two steps that need it')
  // The install step's own block, from its name to the start of the next step.
  const installStart = yaml.indexOf('      - name: Install dependencies')
  const installBlock = yaml.slice(installStart, yaml.indexOf('      - name:', installStart + 1))
  assert.ok(installStart > 0 && installBlock.length > 0)
  assert.doesNotMatch(installBlock, /CWS_/, 'pnpm install must not see the store credentials')

  // Nothing else bounds the run: GitHub's default is six hours. And the job must outlive the
  // script's OWN wait budget — if GitHub kills the job first it prints its own boilerplate,
  // ALREADY_STAGED_NOTE never appears, and the reader re-runs and burns a version number.
  const minutes = Number(/timeout-minutes:\s*(\d+)/.exec(yaml)?.[1])
  assert.ok(minutes > 0, 'the job must carry a timeout')
  assert.ok(
    minutes * 60_000 > cws.POLL_BUDGET_MS,
    `the job (${minutes} min) must outlive the script's own wait budget (${cws.POLL_BUDGET_MS / 60_000} min)`,
  )
})

test('the script gives up on its own schedule, so its explanation is what gets printed', async () => {
  // A clock that jumps past the budget on the second look: attempts are nowhere near spent, so
  // only the time ceiling can end this — and it must end with OUR message.
  let clock = 0
  const store = fakeStore({
    upload: { body: { uploadState: 'SUCCESS' } },
    statuses: [{ body: { lastAsyncUploadState: 'IN_PROGRESS' } }],
  })
  const lines = []
  const code = await cws.run({
    env: FULL_ENV,
    fetchImpl: store.fetchImpl,
    outDir: zipDir(),
    sleep: async () => {},
    out: (line = '') => lines.push(line),
    pollAttempts: 10_000,
    pollIntervalMs: 1,
    pollBudgetMs: 60_000,
    now: () => (clock += 45_000),
  })
  const log = lines.join('\n')
  assert.equal(code, 1)
  assert.ok(log.includes(cws.ALREADY_STAGED_NOTE), 'the do-not-re-run advice is the whole point')
  assert.doesNotMatch(log, /ГОТОВО/)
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
