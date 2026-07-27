#!/usr/bin/env node
// Runner for the LIVE checks. One browser for the whole run; storage is wiped between
// checks by the checks themselves (see reseed()).
//
//   pnpm --filter @say-again/extension e2e:live            # everything
//   pnpm --filter @say-again/extension e2e:live deck-jump  # one file
//   HEADLESS=1 …                                           # no window (you lose the point)
//
// Exit code: 0 if nothing failed, 1 if any check failed. INCONCLUSIVE is deliberately
// NOT a failure — it means the run could not decide (an ad outlasted the window, say),
// and the honest answer to that is "run it again", not "the code is broken".
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { launch, newProbedPage } from './harness.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const CHECKS_DIR = path.join(HERE, 'checks')
const only = process.argv.slice(2)

const files = fs
  .readdirSync(CHECKS_DIR)
  .filter((f) => f.endsWith('.mjs'))
  .filter((f) => only.length === 0 || only.some((o) => f.includes(o)))

if (files.length === 0) {
  console.error(`No checks matched ${JSON.stringify(only)} in ${CHECKS_DIR}`)
  process.exit(2)
}

const ICON = { pass: '  OK ', fail: 'FAIL ', inconclusive: '  ?? ' }
const results = []

console.log('Live checks — REAL youtube.com, real network, real ads. This is slow by nature.\n')
const { ctx, serviceWorker, extensionId } = await launch({ headed: !process.env.HEADLESS })
console.log(`extension loaded: ${extensionId}\n`)
const page = await newProbedPage(ctx)

for (const file of files) {
  // pathToFileURL, not a bare path: on Windows an absolute path starts with a drive
  // letter, which Node's ESM loader reads as an unsupported URL scheme ("c:").
  const { checks } = await import(pathToFileURL(path.join(CHECKS_DIR, file)).href)
  for (const check of checks) {
    console.log(`▶ ${check.name}`)
    const started = Date.now()
    let result
    try {
      result = await check.run({ page, ctx, serviceWorker, log: (m) => console.log(m) })
    } catch (err) {
      result = { status: 'fail', detail: `threw: ${err.message.split('\n')[0]}` }
    }
    const secs = Math.round((Date.now() - started) / 1000)
    console.log(`${ICON[result.status] ?? '  ?  '} ${result.detail}  (${secs}s)\n`)
    results.push({ file, ...check, ...result })
  }
}

await ctx.close()

const failed = results.filter((r) => r.status === 'fail')
const unclear = results.filter((r) => r.status === 'inconclusive')
console.log('─'.repeat(72))
console.log(`${results.filter((r) => r.status === 'pass').length} passed, ${failed.length} failed, ${unclear.length} inconclusive`)
for (const r of failed) console.log(`  FAILED: ${r.name}\n          ${r.detail}\n          why this matters: ${r.why}`)
for (const r of unclear) console.log(`  INCONCLUSIVE: ${r.name} — ${r.detail}`)
process.exit(failed.length ? 1 : 0)
