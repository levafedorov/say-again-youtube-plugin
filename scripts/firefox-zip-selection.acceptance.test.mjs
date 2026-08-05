/**
 * Acceptance tests for item A of `batch/firefox-support`, criteria A5 and A6 — the release path
 * must keep selecting the Chrome archive now that a Firefox build exists beside it.
 *
 * WRITTEN WITHOUT READING the change under test (DEV_RULES §13.6) and without reading the cases the
 * implementer added to `build-release.test.mjs` / `cws-upload.test.mjs`. What is asserted comes from
 * the batch journal (A5, A6) and from the exported signatures of `cws-upload.mjs`.
 *
 * The hazard, stated once: `wxt zip -b firefox` writes TWO archives into the same `.output` folder —
 * `<name>-<version>-firefox.zip` and then `<name>-<version>-sources.zip`, the sources one written
 * SECOND and therefore newest by modification time. A "newest .zip wins" rule would upload the
 * project's source code to the Chrome Web Store. So every test below puts the wrong archives in
 * front of the right one, newest-first, and checks the right one still comes back.
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { readFile } from 'node:fs/promises'
import { after, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { CHROME_ZIP_SUFFIX, newestZip } from './cws-upload.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = join(HERE, '..')

const created = []
after(() => {
  for (const dir of created) rmSync(dir, { recursive: true, force: true })
})

/**
 * A folder of archives with explicit modification times, seconds apart, so "newest" is a fact and
 * not a race. `entries` is written oldest-first; the last one written is also the newest.
 */
function outputFolderWith(entries) {
  const dir = mkdtempSync(join(tmpdir(), 'sayagain-zip-'))
  created.push(dir)
  const base = Date.now() / 1000 - 3600
  entries.forEach((name, index) => {
    const path = join(dir, name)
    writeFileSync(path, 'not a real archive')
    const at = base + index * 60
    utimesSync(path, at, at)
  })
  return dir
}

describe('A5 — the Chrome Web Store upload picks the Chrome archive and nothing else', () => {
  test('picks the Chrome archive even though the Firefox and sources archives are newer', () => {
    const dir = outputFolderWith([
      'say-againextension-1.1.0-chrome.zip',
      'say-againextension-1.1.0-firefox.zip',
      'say-againextension-1.1.0-sources.zip',
    ])
    const picked = newestZip(dir)
    assert.ok(picked, 'a Chrome archive is present and must be found')
    assert.equal(picked.name, 'say-againextension-1.1.0-chrome.zip')
  })

  test('finds nothing at all when only the Firefox build has been zipped — it never falls back to any archive', () => {
    // The failure this prevents is silent and expensive: an upload path that "helpfully" takes
    // whatever zip it can see would push a Firefox add-on, or the source code, into Chrome's store.
    // Empty-handed is the correct answer; the caller can say so out loud.
    const dir = outputFolderWith([
      'say-againextension-1.1.0-firefox.zip',
      'say-againextension-1.1.0-sources.zip',
    ])
    assert.equal(newestZip(dir), null)
  })

  test('does not mistake a sources archive for a Chrome one just because "chrome" appears in its name', () => {
    // The selection rule is a suffix, not a substring. If it ever loosens to `includes('chrome')`,
    // this file — which contains no manifest.json — becomes the upload candidate.
    const dir = outputFolderWith(['say-again-chrome-build-1.1.0-sources.zip'])
    assert.equal(newestZip(dir), null)
  })

  test('picks the freshest Chrome archive when several releases are lying around', () => {
    const dir = outputFolderWith([
      'say-againextension-1.0.0-chrome.zip',
      'say-againextension-1.1.0-chrome.zip',
      'say-againextension-1.1.0-sources.zip',
    ])
    assert.equal(newestZip(dir).name, 'say-againextension-1.1.0-chrome.zip')
  })

  test('returns nothing rather than throwing when the output folder does not exist yet', () => {
    assert.equal(newestZip(join(tmpdir(), 'sayagain-nonexistent-' + Date.now())), null)
  })

  test('keeps the archive suffix pinned to the Chrome one', () => {
    assert.equal(CHROME_ZIP_SUFFIX, '-chrome.zip')
  })

  test('never selects a Firefox or sources archive from the real .output folder either', () => {
    // The same rule against whatever is genuinely on disk right now. It is deliberately tolerant of
    // an empty or absent folder — what it will not tolerate is a non-Chrome archive coming back.
    const out = join(REPO, 'packages', 'extension', '.output')
    if (!existsSync(out)) return
    const picked = newestZip(out)
    if (picked === null) return
    assert.ok(
      picked.name.endsWith('-chrome.zip'),
      `the upload path selected ${picked.name} out of ${readdirSync(out).filter((n) => n.endsWith('.zip')).join(', ')}`,
    )
  })
})

describe('A5 — the release build script points at the Chrome bundle and the Chrome archive', () => {
  // These two are text assertions on `scripts/build-release.mjs`, and that is a compromise worth
  // naming rather than hiding: that script's own `newestZip()` takes no arguments and is not
  // exported, so there is no way to exercise its selection rule from a test. The constants it
  // selects by are the next best anchor. Reported as a finding.

  test('selects the store archive by the Chrome suffix', async () => {
    const source = await readFile(join(REPO, 'scripts', 'build-release.mjs'), 'utf8')
    const match = source.match(/const\s+STORE_ZIP_SUFFIX\s*=\s*'([^']+)'/)
    assert.ok(match, 'build-release.mjs must declare STORE_ZIP_SUFFIX')
    assert.equal(match[1], '-chrome.zip')
  })

  test('reads the built extension from the Chrome output folder, not the Firefox one', async () => {
    const source = await readFile(join(REPO, 'scripts', 'build-release.mjs'), 'utf8')
    const match = source.match(/const\s+BUNDLE_DIR\s*=\s*join\(OUT_DIR,\s*'([^']+)'\)/)
    assert.ok(match, 'build-release.mjs must declare BUNDLE_DIR under OUT_DIR')
    assert.equal(match[1], 'chrome-mv3')
  })

  test('the two release scripts agree on which archive is the store archive', async () => {
    // build-release.mjs shows the human which file will go out; cws-upload.mjs sends it. If those
    // two ever disagree, Lev approves one file and a different one is published.
    const source = await readFile(join(REPO, 'scripts', 'build-release.mjs'), 'utf8')
    const match = source.match(/const\s+STORE_ZIP_SUFFIX\s*=\s*'([^']+)'/)
    assert.equal(match[1], CHROME_ZIP_SUFFIX)
  })
})
