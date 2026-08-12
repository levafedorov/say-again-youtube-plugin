/**
 * Acceptance tests for item A of `batch/firefox-support` — "A Firefox build target exists and
 * produces an add-on AMO would accept" (A1–A6), and DD-33.
 *
 * WRITTEN WITHOUT READING `wxt.config.ts` (DEV_RULES §13.6). Everything asserted here comes from
 * the batch journal's acceptance + public interface and from `docs/mvp/dd.md` DD-33. The config is
 * *called*, never read.
 *
 * WHY THIS FILE LIVES UNDER `src/` AND NOT BESIDE `wxt.config.ts`.
 * `vitest.config.ts` has an explicit `include` allowlist — `['src/**\/*.test.ts',
 * 'wxt.config.test.ts']`. A new file at the package root would be invisible, not merely unrun, and
 * a test that never runs is worse than no test. Landing under `src/` is picked up by the existing
 * glob and needs no configuration change. The subject is one directory up: `../wxt.config`.
 *
 * THE GOLDEN BELOW IS DATA, NOT A READING OF THE IMPLEMENTATION. `CHROME_MANIFEST_BEFORE` and
 * `CHROME_MANIFEST_BEFORE_E2E` were produced by *executing* the pre-change config — the file at
 * `e6477b7^` (`d6906a1`, the last commit before the Firefox work) was extracted with `git show`
 * straight into a temp module, imported, its `manifest({ mode })` called, and the returned object
 * printed as JSON. The source text was never opened. That is what makes A4 ("the Chrome manifest
 * does not change") a real regression test with a before-picture, instead of a restatement of
 * whatever the config happens to say today.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

import config from '../wxt.config'

// ── calling the one manifest definition site ─────────────────────────────────

type Manifest = Record<string, unknown>
type ManifestEnv = { mode: string; browser: string; manifestVersion: 2 | 3 }

/**
 * The public interface fixes this as a *single function* whose argument widened from `({ mode })`
 * to `({ mode, browser, manifestVersion })`. If it ever stops being a function — a plain object, a
 * per-browser record, a second config file — every guarantee below silently stops being checked,
 * so that is an explicit failure rather than a cast.
 */
function manifestFor(env: ManifestEnv): Manifest {
  const declared = config.manifest
  if (typeof declared !== 'function') {
    throw new Error(
      `wxt.config.ts must declare \`manifest\` as ONE function of ({ mode, browser, manifestVersion }) ` +
        `(batch public interface, DD-33 "branches in the one function"), but it is ${typeof declared}. ` +
        `Nothing in this file can be checked while that is true.`,
    )
  }
  return (declared as unknown as (e: ManifestEnv) => Manifest)(env)
}

const chromeProd = () => manifestFor({ mode: 'production', browser: 'chrome', manifestVersion: 3 })
const firefoxProd = () => manifestFor({ mode: 'production', browser: 'firefox', manifestVersion: 3 })
const chromeE2e = () => manifestFor({ mode: 'e2e', browser: 'chrome', manifestVersion: 3 })
const firefoxE2e = () => manifestFor({ mode: 'e2e', browser: 'firefox', manifestVersion: 3 })

function gecko(manifest: Manifest): Record<string, unknown> {
  const bss = manifest.browser_specific_settings as Record<string, unknown> | undefined
  expect(bss, 'the Firefox manifest must carry browser_specific_settings').toBeTruthy()
  const g = bss?.gecko as Record<string, unknown> | undefined
  expect(g, 'browser_specific_settings must carry a `gecko` block').toBeTruthy()
  return g as Record<string, unknown>
}

function without(manifest: Manifest, ...drop: string[]): Manifest {
  const copy = { ...manifest }
  for (const key of drop) delete copy[key]
  return copy
}

// ── the before-picture (see the file header for how it was obtained) ─────────

const CHROME_MANIFEST_BEFORE: Manifest = {
  // Renamed 2026-08-12 by Lev's decision: 'SayAgain — Shadowing on YouTube' (31 chars, inside
  // both store ceilings), which also collapsed the Chrome/Firefox name split. The golden is a
  // captured before-picture, so it is moved ONLY for a decided, recorded change like this one —
  // never to agree with a drift nobody chose.
  name: 'SayAgain — Shadowing on YouTube',
  description:
    'A minimalist shadowing tool, built right into YouTube. For those who want to practice a language in the flow of watching.',
  permissions: ['storage', 'alarms', 'identity'],
  action: {},
  host_permissions: ['*://*.youtube.com/*', 'http://localhost:3000/*'],
  browser_specific_settings: { gecko: { id: 'say-again@example.com', strict_min_version: '109.0' } },
}

const CHROME_MANIFEST_BEFORE_E2E: Manifest = {
  ...CHROME_MANIFEST_BEFORE,
  host_permissions: ['*://*.youtube.com/*', 'http://localhost:3100/*'],
}

/**
 * What `batch/fresh-install` deliberately adds to BOTH manifests, kept SEPARATE from the golden
 * above rather than folded into it. The golden is a captured before-picture — data, not a
 * description of today — and editing it to match the present would quietly retire A4's whole
 * guarantee. Written out here instead, the two additions read as a short, reviewable list, and
 * the equality below still fails on a THIRD key nobody decided on.
 *
 *   • `scripting`               — DD-34. The worker injects the content scripts into the YouTube
 *                                 tabs that were already open at install or update; Chrome puts
 *                                 a `content_scripts` entry only into documents that begin
 *                                 loading afterwards. No host permission is added with it, so
 *                                 there is no permission warning and no installed copy is
 *                                 disabled pending re-acceptance (AC-104's rule, honoured).
 *   • `minimum_chrome_version`  — DD-35, AC-112. Tied to one manifest key:
 *                                 `content_scripts[].world: "MAIN"`, the timedtext sniffer,
 *                                 which Chrome honours from 111.
 *
 * BOTH VALUES BELOW ARE PINNED EXACTLY, not merely checked for presence — the equalities that
 * consume them compare values, which is what makes A4 total. So this is one of the THREE places a
 * raise of the Chrome floor has to be edited, the others being `wxt.config.ts` itself and
 * `wxt.config.test.ts`'s whole-manifest equality. The at-least checks in that file are there to
 * catch a floor being LOWERED; they are not where a raise gets registered.
 */
const FRESH_INSTALL_ADDITIONS: Manifest = {
  permissions: [...(CHROME_MANIFEST_BEFORE.permissions as string[]), 'scripting'],
  minimum_chrome_version: '111',
}

/** The golden, minus the key Firefox support removed, plus the two this batch added. */
function chromeExpected(before: Manifest): Manifest {
  return { ...without(before, 'browser_specific_settings'), ...FRESH_INSTALL_ADDITIONS }
}

// ── A1: MV3 is pinned, and MV2 is not reachable by any command ───────────────

describe('A1 — the Firefox target is manifest version 3, and version 2 is unreachable', () => {
  it('pins the manifest version in the config itself, so every command inherits it — including a hand-typed one', () => {
    // DD-33: the pin is `manifestVersion: 3` in wxt.config.ts and deliberately NOT a `--mv3` flag
    // repeated per script, "and it is wrong the first time someone types `wxt build -b firefox` by
    // hand". WXT 0.19 otherwise resolves Firefox to MV2 (resolve-config.mjs:37), which is DW-86's
    // collapse. This assertion is the whole difference between "unlikely" and "unreachable".
    expect(config.manifestVersion).toBe(3)
  })

  it('leaves no command in the repository that could ask for a manifest-version-2 Firefox build', () => {
    const offenders: string[] = []
    for (const file of repoCommandFiles()) {
      const text = readFileSync(file, 'utf8')
      if (/--mv2\b|--manifest-version[= ]2\b|manifestVersion:\s*2\b/.test(text)) offenders.push(file)
    }
    expect(
      offenders,
      'a command asking for MV2 puts DW-86 back in reach: MV2 Firefox has no `browser.action`, ' +
        'and `background.ts` dereferences it at module scope',
    ).toEqual([])
  })

  it('keeps the output-folder contract item C builds on: firefox-mv3 in production, firefox-mv3-e2e under --mode e2e', () => {
    // The public interface says this template is *relied on* by item C and must not change.
    const template = config.outDirTemplate
    expect(template).toBe('{{browser}}-mv{{manifestVersion}}{{modeSuffix}}')

    const render = (browser: string, modeSuffix: string) =>
      String(template)
        .replaceAll('{{browser}}', browser)
        .replaceAll('{{manifestVersion}}', String(config.manifestVersion))
        .replaceAll('{{modeSuffix}}', modeSuffix)

    expect(render('firefox', '')).toBe('firefox-mv3')
    expect(render('firefox', '-e2e')).toBe('firefox-mv3-e2e')
    expect(render('chrome', '')).toBe('chrome-mv3')
    expect(render('chrome', '-e2e')).toBe('chrome-mv3-e2e')
  })
})

// ── A3: the gecko block ──────────────────────────────────────────────────────

describe('A3 — the Firefox manifest identifies the add-on with a real id, not a placeholder', () => {
  it('carries the add-on id Lev registered on a domain he owns', () => {
    expect(gecko(firefoxProd()).id).toBe('sayagain@say-again.app')
  })

  it('carries no placeholder address of any shape — the old say-again@example.com must be gone', () => {
    // The negative direction: a red here means someone put a stand-in back, and AMO would either
    // reject it or bind the listing to an address nobody controls.
    const id = String(gecko(firefoxProd()).id)
    expect(id).not.toMatch(/example\.(com|org|net|invalid)/i)
    expect(id).not.toMatch(/\b(placeholder|todo|changeme|test)\b/i)
    expect(id).toMatch(/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i)
  })

  it('pins the OAuth redirect URL Google sign-in on Firefox will use, so a change to the id cannot pass unnoticed', () => {
    // Gecko derives the redirect URL as lowercase-hex SHA-1 of the UTF-8 id under
    // extensions.allizom.org (DD-33, ext-identity.js). Changing the id silently changes this URL
    // and costs a re-registration in Supabase's redirect allowlist. Recomputed here from the id
    // itself, so the two can never drift apart in silence.
    const id = String(gecko(firefoxProd()).id)
    const hash = createHash('sha1').update(Buffer.from(id, 'utf8')).digest('hex')
    expect(`https://${hash}.extensions.allizom.org/`).toBe(
      'https://f8b3bc69daf74e11dce2875a338143871fb212a1.extensions.allizom.org/',
    )
  })

  it('accepts a raise of the minimum Firefox version but never a drop below 128 — the floor world:"MAIN" needs', () => {
    // Deliberately an invariant, not an equality. 128 is a floor with a documented reason (the
    // `world: "MAIN"` content-script key, bug 1736575, DW-9); a future raise to 140 for
    // data_collection_permissions must stay green, a slide back to 109 must go red.
    const raw = gecko(firefoxProd()).strict_min_version
    expect(typeof raw, 'strict_min_version must be a string, the way AMO reads it').toBe('string')
    expect(String(raw)).toMatch(/^\d+(\.\d+)*$/)
    const major = Number.parseInt(String(raw).split('.')[0]!, 10)
    expect(
      major,
      `strict_min_version is ${raw}; below 128 the timedtext sniffer's world:"MAIN" content script ` +
        `is not injected at all, so there is no transcript, no strip and no capture`,
    ).toBeGreaterThanOrEqual(128)
  })
})

// ── A3: data collection, which is a legal statement ──────────────────────────

describe('A3 — the data-collection declaration says what the extension actually sends', () => {
  const collection = () =>
    gecko(firefoxProd()).data_collection_permissions as { required?: unknown[]; optional?: unknown[] }

  it('requires exactly one category — the subtitle phrase that goes out to be translated', () => {
    expect(collection().required).toEqual(['websiteContent'])
  })

  it('offers the four account-shaped and analytics categories as optional, whatever order they are written in', () => {
    expect([...(collection().optional ?? [])].sort()).toEqual(
      [
        'authenticationInfo',
        'browsingActivity',
        'personallyIdentifyingInfo',
        'technicalAndInteraction',
      ].sort(),
    )
  })

  it('never requires technicalAndInteraction — Mozilla forbids requiring analytics, and a listing that does is refused', () => {
    // The single loudest thing to guard: moving analytics from `optional` to `required` looks like
    // tidying and is a policy breach. DD-33: "`technicalAndInteraction` cannot be required".
    expect(collection().required).not.toContain('technicalAndInteraction')
  })

  it('declares no category the product does not collect — no payment, location, health, search or bookmark data', () => {
    // Guards the other tidying failure: pasting Mozilla's full category list "to be safe" tells
    // every installer we take their financial and health data. DD-33 lists these omissions as
    // deliberate and checkable.
    const declared = new Set([...(collection().required ?? []), ...(collection().optional ?? [])])
    for (const never of [
      'financialAndPaymentInfo',
      'locationInfo',
      'healthInfo',
      'searchTerms',
      'bookmarksInfo',
      'personalCommunications',
      'none',
    ]) {
      expect(declared, `${never} is declared but the extension does not collect it`).not.toContain(never)
    }
  })

  it('carries nothing in the data-collection block beyond `required` and `optional`', () => {
    expect(Object.keys(collection()).sort()).toEqual(['optional', 'required'])
  })
})

// ── the AMO name ceiling, which is the reason this work exists ───────────────

describe('A2/A3 — the Firefox name fits AMO’s ceiling', () => {
  it('is at most 45 characters, which is the limit web-ext lint fails the build on', () => {
    // The durable form of the test. Not "the name is this exact string" — the value may be
    // rewritten — but "the name fits", which is the constraint AMO actually enforces and the one
    // error that made `lint:firefox` exit non-zero before this work.
    const name = String(firefoxProd().name)
    expect(name.length, `Firefox name is ${name.length} characters: "${name}"`).toBeLessThanOrEqual(45)
  })

  it('still names the product, so shortening cannot turn into truncating', () => {
    expect(String(firefoxProd().name)).toMatch(/SayAgain/i)
    expect(String(firefoxProd().name).trim().length).toBeGreaterThan(10)
  })

  it('leaves the Chrome name alone — Chrome has no such limit and its store listing must not move', () => {
    expect(chromeProd().name).toBe(CHROME_MANIFEST_BEFORE.name)
  })
})

// ── A4: the Chrome regression that would cost a release ──────────────────────

describe('A4 — the Chrome manifest is what it was, minus one key and plus the two this batch decided', () => {
  it('matches the manifest the previous commit produced, with browser_specific_settings the one and only loss', () => {
    // The whole of A4 in one assertion, against a before-picture computed from d6906a1, now with
    // batch/fresh-install's two deliberate additions listed beside it. Any OTHER Chrome key
    // added, removed or re-valued shows up here as a diff naming the key.
    expect(chromeProd()).toEqual(chromeExpected(CHROME_MANIFEST_BEFORE))
  })

  it('does the same under --mode e2e, so the harness build cannot regress either', () => {
    expect(chromeE2e()).toEqual(chromeExpected(CHROME_MANIFEST_BEFORE_E2E))
  })

  it('carries no browser_specific_settings at all — not an empty one, not a stale one', () => {
    expect(chromeProd()).not.toHaveProperty('browser_specific_settings')
    expect(chromeE2e()).not.toHaveProperty('browser_specific_settings')
  })

  it('leaks no gecko value into the Chrome artifact — no add-on id, no minimum version, no placeholder', () => {
    // Cross-target contamination, checked over the whole serialized manifest rather than one key,
    // because the hazard DD-33 names is "two live values for one conceptual key, in one file, with
    // the wrong one at the top".
    const serialized = JSON.stringify(chromeProd())
    for (const marker of ['gecko', 'sayagain@say-again.app', 'say-again@example.com', 'strict_min_version']) {
      expect(serialized, `the Chrome manifest still mentions ${marker}`).not.toContain(marker)
    }
  })
})

// ── the divergence list is itself the decision (DD-33's table) ───────────────

describe('the two build targets differ in exactly the one key DD-33 decided, and no second', () => {
  it('differs only in `browser_specific_settings`', () => {
    // The test that screams when a per-browser branch appears that nobody decided. DD-33:
    // "the list is the decision … that is what makes A4's guarantee testable as a near-equality
    // rather than as an argument about which differences were intended."
    //
    // 2026-08-12: the list was `['browser_specific_settings', 'name']` until Lev renamed the
    // extension to a 31-character title. `name` branched only because AMO caps a listing name at
    // 45 characters and the Chrome name was 47; the new title clears both ceilings, so the
    // branch is gone and one user-facing string has one home again. The list SHRANK, which is
    // the direction that costs nothing — this assertion exists to catch a key appearing, not a
    // key leaving.
    const chrome = chromeProd()
    const firefox = firefoxProd()
    const keys = new Set([...Object.keys(chrome), ...Object.keys(firefox)])
    const differing = [...keys]
      .filter((key) => JSON.stringify(chrome[key]) !== JSON.stringify(firefox[key]))
      .sort()
    expect(differing).toEqual(['browser_specific_settings'])
  })

  it('gives the Firefox build the same permissions, host permissions and action as Chrome', () => {
    const firefox = firefoxProd()
    expect(firefox.permissions).toEqual(FRESH_INSTALL_ADDITIONS.permissions)
    expect(firefox.host_permissions).toEqual(CHROME_MANIFEST_BEFORE.host_permissions)
    expect(firefox.action).toEqual(CHROME_MANIFEST_BEFORE.action)
    expect(firefox.description).toEqual(CHROME_MANIFEST_BEFORE.description)
  })

  it('keeps the Firefox build’s only mode difference the backend it talks to', () => {
    // --mode e2e must move the fake-backend host permission and nothing else, on Firefox exactly as
    // on Chrome — otherwise item C's harness build is not the same add-on it ships.
    expect(without(firefoxE2e(), 'host_permissions')).toEqual(without(firefoxProd(), 'host_permissions'))
    expect(firefoxE2e().host_permissions).toEqual(CHROME_MANIFEST_BEFORE_E2E.host_permissions)
  })

  it('gives a Chromium-family target that is not Chrome no gecko settings either', () => {
    // The branch must be "is this Firefox", not "is this something other than Chrome". An Edge or
    // Opera build carrying a gecko id and a 44-character name would be wrong in both directions.
    for (const browser of ['edge', 'opera']) {
      const manifest = manifestFor({ mode: 'production', browser, manifestVersion: 3 })
      expect(manifest, `${browser} must not receive browser_specific_settings`).not.toHaveProperty(
        'browser_specific_settings',
      )
    }
  })
})

// ── A1/A2: the commands themselves ───────────────────────────────────────────

/**
 * The scripts the package declared at `d6906a1`, the commit before the Firefox work. Same
 * provenance as the manifest golden above: `git show e6477b7^:packages/extension/package.json`,
 * parsed as JSON, never read as source. The public interface promises these keep "their exact
 * current meaning (Chrome)".
 *
 * **Never edit an entry here to agree with a change somebody made to `package.json`.** The whole
 * value of this list is that it was not written by the person changing the thing it guards: it is
 * what git says the file contained, and an entry rewritten to match today's file can never fail
 * again for the reason it was created. A command that is deliberately changed is declared in
 * `SCRIPTS_MOVED_SINCE` below instead, which keeps the historical value visible beside the new
 * one and keeps this list honest about its own provenance.
 */
const SCRIPTS_BEFORE: Record<string, string> = {
  dev: 'wxt',
  build: 'wxt build',
  typecheck: 'wxt prepare && tsc --noEmit',
  test: 'vitest run --passWithNoTests',
  e2e: 'playwright test -c e2e/playwright.config.ts',
  'e2e:build': 'wxt build --mode e2e && playwright test -c e2e/playwright.config.ts',
  'e2e:live': 'node e2e/live/run.mjs',
  zip: 'wxt zip',
}

/**
 * The only commands above that a later change deliberately moved, each with what it moved to.
 * Anything not named here must still match `SCRIPTS_BEFORE` word for word.
 *
 * **`e2e` / `e2e:build` — 2026-08-10, `dd.md` DD-37.** Both used to invoke Playwright, and the
 * build, directly. That fixed the e2e port, the build folder and the backend origin for the whole
 * machine, so two runs anywhere on it shared one fake backend and one output folder and corrupted
 * each other without saying so. Both now go through one launcher that owns this worktree's port
 * and takes an exclusive lock. What the golden above guards is untouched: still ONE command each,
 * still Chrome, still the `--mode e2e` build.
 *
 * **`typecheck` — 2026-08-11, `dd.md` DD-39.** `tsc` became `vue-tsc`, and the checker is the
 * whole change: plain `tsc` put **zero** of the 22 SFCs in its program, so nothing inside any
 * `<script setup lang="ts">` block and no template expression was checked by anything, and a
 * stale identifier in one shipped as a runtime crash. `vue-tsc` is what WXT's own Vue template
 * ships for this; `@wxt-dev/module-vue` does not type-check and never claimed to. Neither half
 * of the command changed shape: `wxt prepare` still runs first, for the same reason (it writes
 * `.wxt/tsconfig.json` and the generated types the check reads), and the second half is still
 * one `--noEmit` check of the same project. No browser is named here either.
 */
const SCRIPTS_MOVED_SINCE: Record<string, string> = {
  e2e: 'node e2e/run.mjs',
  'e2e:build': 'node e2e/run.mjs --build',
  typecheck: 'wxt prepare && vue-tsc --noEmit',
}

/**
 * The most `&&`-joined steps each exempted command may be, as a DECLARED number.
 *
 * **Why a table and not `steps(SCRIPTS_BEFORE[name])`.** The rule being enforced is "an exemption
 * may not smuggle extra work into a command", and deriving the cap from history gets that wrong
 * for any command that was already REDUCED. `e2e:build` was two steps at `d6906a1`
 * (`wxt build --mode e2e && playwright test …`) and DD-37 cut it to one; a history-derived cap
 * would happily re-admit a second — `node e2e/run.mjs --build && node ../../scripts/leak.mjs`
 * passes a 2-≤-2 test — which is the smuggling this guard exists to stop. The original flat
 * "no `&&`" rule was a RATCHET: once reduced, never regained. This table keeps that ratchet and
 * writes each notch down explicitly instead of inferring it.
 *
 * **Never raise a number here to make a command you just wrote pass.** Same warning as
 * `SCRIPTS_BEFORE`, for the same reason: a cap edited to agree with today's file can never fail
 * again for the reason it was created. Raising one is a decision to argue for in `dd.md`, and it
 * should be as hard as adding the exemption itself.
 */
const EXEMPTION_STEP_CAP: Record<string, number> = {
  e2e: 1, // `node e2e/run.mjs` — DD-37 reduced it from two, and it stays reduced
  'e2e:build': 1, // `node e2e/run.mjs --build` — likewise
  typecheck: 2, // `wxt prepare && vue-tsc --noEmit` — DD-39; `wxt prepare` is load-bearing
}

const packageJson = () =>
  JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')) as {
    scripts: Record<string, string>
    devDependencies: Record<string, string>
  }

describe('A1/A2 — one command builds the add-on, one command validates it', () => {
  it('adds build:firefox, zip:firefox and lint:firefox', () => {
    const scripts = packageJson().scripts
    for (const name of ['build:firefox', 'zip:firefox', 'lint:firefox']) {
      expect(Object.keys(scripts), `\`${name}\` is missing`).toContain(name)
    }
  })

  it('leaves every command that existed before word for word — build, zip and e2e still mean Chrome', () => {
    // A Chrome release runs through these. A stray `-b firefox` appended to `build` would ship the
    // wrong artifact to the Chrome Web Store without a single test noticing.
    const scripts = packageJson().scripts
    for (const [name, before] of Object.entries(SCRIPTS_BEFORE)) {
      const expected = SCRIPTS_MOVED_SINCE[name] ?? before
      expect(scripts[name], `\`${name}\` changed meaning`).toBe(expected)
    }
  })

  it('lets a command move only through a declared exemption, and never into another browser', () => {
    // An exemption is the ONE way this golden can be weakened, so the exemption list is itself
    // guarded. Without this, "declare it and move on" would be a door anybody could walk a
    // `-b firefox` through — which is the single failure the golden beside it exists to catch.
    const scripts = packageJson().scripts
    for (const [name, moved] of Object.entries(SCRIPTS_MOVED_SINCE)) {
      expect(Object.keys(SCRIPTS_BEFORE), `\`${name}\` is exempted but never existed before`).toContain(name)
      expect(moved, `\`${name}\` was exempted into a Firefox command`).not.toMatch(/firefox/i)
      // WHAT THIS HOLDS, EXACTLY: an exempted command may be no more steps than the number
      // declared for it in EXEMPTION_STEP_CAP, nor more than it had at `d6906a1` — the lower of
      // the two.
      //
      // WHAT IT DOES NOT HOLD, said plainly because a guard that reads stronger than it is is
      // worse than no guard (DEV_RULES §12.1): it does not police what the steps DO. `typecheck`
      // is allowed two, so a second step running something other than a type check would pass
      // here — the golden string above is what pins content, and it is the only thing that does.
      //
      // The flat `not.toContain('&&')` this replaced could never have admitted a legitimate
      // `typecheck` exemption: `wxt prepare &&` has to survive, or the checker reads a
      // `.wxt/tsconfig.json` that has not been written yet. So it was a mis-stated rule rather
      // than an inconvenient one — but it was ALSO a ratchet, and replacing it with a
      // history-derived cap would have released that ratchet for `e2e:build`, which DD-37 had
      // already cut from two steps to one. Hence the declared table rather than `SCRIPTS_BEFORE`.
      const steps = (command: string) => command.split('&&').length
      // A new exemption must arrive WITH its cap, or it would be governed by whatever default
      // sat here — a door of exactly the kind this test exists to keep shut.
      expect(
        Object.keys(EXEMPTION_STEP_CAP),
        `\`${name}\` is exempted but declares no step cap`,
      ).toContain(name)
      const cap = Math.min(EXEMPTION_STEP_CAP[name], steps(SCRIPTS_BEFORE[name]))
      expect(
        steps(moved),
        `\`${name}\` is ${steps(moved)} step(s) but is capped at ${cap}`,
      ).toBeLessThanOrEqual(cap)
      expect(scripts[name], `\`${name}\` is exempted but does not match the exemption`).toBe(moved)
      expect(moved, `\`${name}\` was exempted to the value it already had`).not.toBe(SCRIPTS_BEFORE[name])
    }
  })

  it('builds and zips against the Firefox target', () => {
    const scripts = packageJson().scripts
    expect(scripts['build:firefox']).toMatch(/(-b|--browser)[= ]firefox/)
    expect(scripts['zip:firefox']).toMatch(/(-b|--browser)[= ]firefox/)
  })

  it('points AMO’s validator at the folder the Firefox build actually writes', () => {
    // A2 is only worth anything if the validator reads the artifact A1 produced. A lint command
    // aimed at a stale or missing folder exits 0 and proves nothing.
    const lint = packageJson().scripts['lint:firefox']!
    expect(lint).toMatch(/web-ext\s+lint/)
    expect(lint).toContain('.output/firefox-mv3')
  })

  it('has web-ext installed, so lint:firefox is a command that can actually run', () => {
    expect(Object.keys(packageJson().devDependencies)).toContain('web-ext')
  })
})

// ── the typecheck net is over the SFCs, not merely NAMED (DD-39) ─────────────
//
// The golden string above pins the checker's NAME — `wxt prepare && vue-tsc --noEmit`. It says
// nothing about what that checker is POINTED AT, and the gap between those two is the failure
// item C existed to end. It matters past this batch: DD-38 says in as many words that a stale
// identifier in a `<script setup>` body is neither a type error nor a bundler error — a bare
// identifier reads as a global — so it ships and throws in front of a user, and wave 2 moves
// constants OUT of these files on the strength of the net existing.
//
// WHAT THE EXCLUDE TEST BELOW IS WORTH — MEASURED, because the first draft of this comment
// guessed and the guess was wrong. Adding `"src/**/*.vue"` to `tsconfig.json`'s `exclude` does
// NOT drop 22 files. It drops ONE, and `vue-tsc` still exits 0. `exclude` filters the ROOT set
// only; every SFC still reachable by import from an included `.ts` file stays in the program on
// that strength alone, and 21 of the 22 are reachable from the four entrypoint `.ts` files. The
// single casualty is `components/redesign/InPlayerDeck.vue` — which is imported by nothing.
//
// So this catches a real regression (a config change that takes SFCs out of the root set) and the
// honest size of it today is one file. It is kept because it is nearly free, and because that
// small blast radius is a property of today's import graph rather than a guarantee: the more of
// these files that stop being reachable, the more an `exclude` costs.
//
// WHAT IT DOES NOT CATCH, which is the larger hole: an SFC leaving the program because nothing
// imports it any more. That needs no config change at all, so nothing here sees it —
// `InPlayerDeck.vue` is already in exactly that state and this test is silent about it.
//
// THE DIRECT VERSION, deliberately not built here: run `vue-tsc --noEmit --listFiles` and diff the
// `.vue` entries against the SFCs on disk. It admits no argument and would catch both shapes — but
// it costs ~35 s against a 22 s suite, so it belongs in the `extension-build` CI job, which
// already pays for a real build, rather than in `ci`, which every push runs.
describe('the .vue typecheck net (DD-39) covers the SFCs, and is not just a renamed command', () => {
  const extensionTsconfig = () =>
    JSON.parse(readFileSync(fileURLToPath(new URL('../tsconfig.json', import.meta.url)), 'utf8')) as {
      exclude?: string[]
    }

  // Declared here rather than reusing the file-scope `packageRoot` below, which is defined AFTER
  // this block: that works only because these run at test time, and a reader should not have to
  // establish that before trusting the walk.
  const root = fileURLToPath(new URL('..', import.meta.url))

  /** Every SFC under `src/`, relative to the package root — the files that must be checked. */
  const sfcsUnderSrc = (dir = fileURLToPath(new URL('.', import.meta.url)), out: string[] = []) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry)
      if (statSync(full).isDirectory()) sfcsUnderSrc(full, out)
      else if (entry.endsWith('.vue')) out.push(full.slice(root.length).replace(/\\/g, '/'))
    }
    return out
  }

  it('has vue-tsc installed, so the typecheck command is one that can actually read a .vue file', () => {
    // `tsc` cannot: it put ZERO .vue files in its program, which is the state DD-39 ended.
    // `@wxt-dev/module-vue` is not a substitute — it does no type-checking and never claimed to.
    expect(Object.keys(packageJson().devDependencies)).toContain('vue-tsc')
  })

  /**
   * A tsconfig `exclude` entry as a regex over package-relative paths. Scanned character by
   * character rather than by chained `.replace()`s: the chained form needs a placeholder to hold
   * `**` while `*` is rewritten, and any placeholder is a character that can end up in the output.
   *
   * The semantics that matter here: `*` and `?` do not cross `/`, `**` does, and a pattern with no
   * wildcard at all names a path AND everything beneath it — which is how `"e2e"` excludes
   * `e2e/**`.
   */
  const excludeMatcher = (pattern: string) => {
    if (!/[*?]/.test(pattern)) {
      return new RegExp('^' + pattern.replace(/[.+^${}()|[\]\\*?]/g, '\\$&') + '(/|$)')
    }
    let out = ''
    for (let i = 0; i < pattern.length; i++) {
      const char = pattern[i]!
      if (char === '*') {
        if (pattern[i + 1] === '*') {
          out += '.*'
          i++
        } else {
          out += '[^/]*'
        }
      } else if (char === '?') {
        out += '[^/]'
      } else {
        out += char.replace(/[.+^${}()|[\]\\]/g, '\\$&')
      }
    }
    return new RegExp('^' + out + '$')
  }

  it('takes no SFC out of the typecheck root set', () => {
    const sfcs = sfcsUnderSrc()
    // A guard over an empty set passes for the wrong reason. No files found means the walk is
    // broken, not that the config is clean.
    expect(sfcs.length, 'found no .vue files under src/ — this test is measuring nothing').toBeGreaterThan(0)

    for (const pattern of extensionTsconfig().exclude ?? []) {
      const rx = excludeMatcher(pattern)

      expect(
        sfcs.filter((file) => rx.test(file)),
        `tsconfig.json excludes ${JSON.stringify(pattern)}, which takes these SFCs out of the ` +
          `typecheck root set. Read the block above this test before relaxing it: the command ` +
          `still reads \`vue-tsc\` and the golden guard above still passes, so this is silent.`,
      ).toEqual([])
    }
  })
})

// ── built artifacts (A1, A6) ─────────────────────────────────────────────────
//
// These six need a real build, and `.output/` is not committed, so they are the only conditional
// tests in the file. Everything a unit test can hold is held above.
//
// THE CONDITION IS CURRENCY, NOT EXISTENCE, and that distinction is the whole point. A folder that
// merely exists proves nothing about the change under test: an artifact built before the change
// reports the values from before the change. That fails loudly in the lucky case — which teaches
// people to re-run instead of read, the lesson DW-89 already paid for — and in the unlucky case it
// quietly PASSES, which is worse, because these six exist precisely to check what the config's
// return value cannot tell you. A pass from a stale folder is a lie.
//
// So each artifact is compared against the files that decide what it contains, and an artifact
// older than its inputs counts as NO EVIDENCE, not as evidence of failure: the suite skips and its
// name says which command would produce the evidence. Same shape as `scripts/build-release.mjs`,
// which records the moment it starts and refuses any artifact written before then.

const packageRoot = fileURLToPath(new URL('..', import.meta.url))
const outDir = join(packageRoot, '.output')
const firefoxBuilt = join(outDir, 'firefox-mv3', 'manifest.json')
const chromeBuilt = join(outDir, 'chrome-mv3', 'manifest.json')
const readManifest = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as Manifest

/**
 * The files that decide what a built manifest says. STATTED, never read — `wxt.config.ts` is the
 * implementation this file is deliberately blind to (§13.6), and a modification time is not its
 * contents.
 */
const MANIFEST_INPUTS = [join(packageRoot, 'wxt.config.ts'), join(packageRoot, 'package.json')]

/** `null` when the artifact is usable evidence; otherwise why it is not, and what to run. */
function noEvidence(artifact: string, command: string): string | null {
  if (!existsSync(artifact)) return `nothing built yet — run \`${command}\``
  const builtAt = statSync(artifact).mtimeMs
  const newer = MANIFEST_INPUTS.filter((input) => existsSync(input) && statSync(input).mtimeMs > builtAt)
  if (newer.length > 0) {
    return `the build predates ${newer.map((p) => basename(p)).join(' and ')}, so it describes the code as it was — run \`${command}\``
  }
  return null
}

const noted = (reason: string | null) => (reason === null ? '' : ` [NO EVIDENCE: ${reason}]`)

const FIREFOX_BUILD = 'pnpm --filter @say-again/extension build:firefox'
const CHROME_BUILD = 'pnpm --filter @say-again/extension build'
const FIREFOX_ZIP = 'pnpm --filter @say-again/extension zip:firefox'

const firefoxGap = noEvidence(firefoxBuilt, FIREFOX_BUILD)
const chromeGap = noEvidence(chromeBuilt, CHROME_BUILD)
const firefoxArchive = existsSync(outDir)
  ? readdirSync(outDir).find((name) => name.endsWith('-firefox.zip'))
  : undefined
const zipGap =
  firefoxArchive === undefined
    ? `no Firefox archive in .output — run \`${FIREFOX_ZIP}\``
    : noEvidence(join(outDir, firefoxArchive), FIREFOX_ZIP)

// The reason has to reach a human, and the describe title is not enough on its own: Vitest 2.1's
// reporters do not print skipped tests at all, so a silently skipped suite looks exactly like a
// suite that ran. Saying it out loud on stderr is what makes the gap visible in `pnpm test`.
for (const [what, gap] of [
  ['the Firefox manifest checks', firefoxGap],
  ['the Chrome manifest check', chromeGap],
  ['the Firefox archive check', zipGap],
] as const) {
  if (gap !== null) {
    console.warn(`build-targets.acceptance: SKIPPING ${what} — ${gap}`)
  }
}

describe.skipIf(firefoxGap !== null)(`A1 — the built Firefox artifact${noted(firefoxGap)}`, () => {
  it('is manifest version 3, never 2', () => {
    expect(readManifest(firefoxBuilt).manifest_version).toBe(3)
  })

  it('has a background event page, never a service worker', () => {
    // The shape Firefox needs. A `service_worker` here is a build that installs and then does
    // nothing at all: no sync, no translation, no auth.
    const background = readManifest(firefoxBuilt).background as Record<string, unknown>
    expect(Array.isArray(background?.scripts)).toBe(true)
    expect((background.scripts as unknown[]).length).toBeGreaterThan(0)
    expect(background).not.toHaveProperty('service_worker')
  })

  it('carries no manifest-version-2 key that would prove the pin was lost', () => {
    const manifest = readManifest(firefoxBuilt)
    expect(manifest).not.toHaveProperty('browser_action')
    expect(manifest).not.toHaveProperty('page_action')
    expect(manifest).toHaveProperty('action')
  })

  it('ships the name and gecko block AMO will read, not just the ones the config computes', () => {
    const manifest = readManifest(firefoxBuilt)
    expect(String(manifest.name).length).toBeLessThanOrEqual(45)
    const g = (manifest.browser_specific_settings as Record<string, Record<string, unknown>>).gecko
    expect(g.id).toBe('sayagain@say-again.app')
    expect(Number.parseInt(String(g.strict_min_version), 10)).toBeGreaterThanOrEqual(128)
    expect(g.data_collection_permissions).toBeTruthy()
  })
})

describe.skipIf(chromeGap !== null)(`A4 — the built Chrome artifact${noted(chromeGap)}`, () => {
  it('is still a service-worker MV3 build with no gecko block', () => {
    const manifest = readManifest(chromeBuilt)
    expect(manifest.manifest_version).toBe(3)
    expect(manifest.background).toHaveProperty('service_worker')
    expect(manifest).not.toHaveProperty('browser_specific_settings')
  })
})

// ── AC-111 / DD-34: the content-script list the worker will inject ───────────
//
// DD-34 puts exactly three assertions here, and puts them HERE rather than beside the injection
// seam, because the seam structurally cannot see them. `activate-open-tabs.ts` reads
// `runtime.getManifest().content_scripts` and injects whatever it finds; if WXT renamed an output
// file, or dropped the `world` key, or stopped emitting `content_scripts` at all, the seam would
// faithfully inject nothing — or inject the isolated app into a page with no sniffer in it — and no
// unit test could tell, because a unit test hands the seam its own list. The failure would be
// silent: an already-open tab that stays dead exactly as it did before the fix.
//
//   1. `content_scripts` exists.
//   2. EXACTLY ONE entry declares `world: "MAIN"` — that is the timedtext sniffer, and it is what
//      the injection order is about. Zero means the sniffer stopped being a MAIN-world script and
//      there is no transcript on any page; two means an entry was duplicated and the page's `fetch`
//      gets wrapped twice.
//   3. Every `js` path named there is a file that actually EXISTS in the output folder. This is the
//      WXT-output-rename guard: `scripting.executeScript` with a path that is not in the package
//      fails per tab, and the whole activation of that tab is lost.
//
// Both artifacts are checked. The Chrome one is where the defect lives (Gecko injects into
// already-open tabs by itself, DD-34), but the file list and the world are unbranched, so a rename
// that reached only one of the two outputs is worth hearing about.

/**
 * The entrypoint sources decide the FILE NAMES in `content_scripts`, so for these three checks an
 * artifact older than any of them is no evidence either — the same rule the manifest inputs already
 * follow above, applied to the inputs that actually decide this part of the manifest. Statted,
 * never read (§13.6).
 */
const ENTRYPOINT_INPUTS = (function collect(dir: string): string[] {
  if (!existsSync(dir)) return []
  const out: string[] = []
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry)
    if (statSync(path).isDirectory()) out.push(...collect(path))
    else out.push(path)
  }
  return out
})(join(packageRoot, 'src', 'entrypoints'))

function contentScriptsGap(artifact: string, command: string): string | null {
  const manifestReason = noEvidence(artifact, command)
  if (manifestReason !== null) return manifestReason
  const builtAt = statSync(artifact).mtimeMs
  const newer = ENTRYPOINT_INPUTS.filter((input) => statSync(input).mtimeMs > builtAt)
  if (newer.length > 0) {
    return `the build predates ${newer.length} entrypoint source(s), starting with ${basename(
      newer[0]!,
    )}, so its content-script file list describes the code as it was — run \`${command}\``
  }
  return null
}

for (const [target, artifact, command] of [
  ['Chrome', chromeBuilt, CHROME_BUILD],
  ['Firefox', firefoxBuilt, FIREFOX_BUILD],
] as const) {
  const gap = contentScriptsGap(artifact, command)
  if (gap !== null) {
    console.warn(`build-targets.acceptance: SKIPPING the ${target} content-script checks — ${gap}`)
  }

  describe.skipIf(gap !== null)(
    `AC-111 — what the worker will find in the built ${target} manifest and inject${noted(gap)}`,
    () => {
      const scripts = () => {
        const declared = readManifest(artifact).content_scripts
        expect(
          Array.isArray(declared),
          'the built manifest declares no `content_scripts` array at all — the injection seam reads ' +
            'this list and would activate nothing, in every already-open tab, silently',
        ).toBe(true)
        return declared as Array<{ js?: unknown; world?: unknown; matches?: unknown }>
      }

      it('declares its content scripts, which is the list the injection reads', () => {
        expect(scripts().length).toBeGreaterThan(0)
      })

      it('declares exactly one main-world script — the timedtext sniffer, and nothing else', () => {
        const main = scripts().filter((entry) => entry.world === 'MAIN')
        expect(
          main.length,
          `${main.length} entries declare world "MAIN". None means the sniffer is no longer a ` +
            `main-world script, so it cannot patch the page's fetch and no video has a transcript; ` +
            `two means one page would get its fetch wrapped twice.`,
        ).toBe(1)
      })

      it('names no world it does not mean — every entry is MAIN, ISOLATED, or silent', () => {
        // DD-34 accepts that `getManifest()` is trusted to report `world`. A value outside these two
        // is read by the seam as "not MAIN", which quietly demotes the sniffer to second place and
        // collapses the ordering the whole decision rests on.
        for (const entry of scripts()) {
          expect(
            entry.world === undefined || entry.world === 'MAIN' || entry.world === 'ISOLATED',
            `an entry declares world ${JSON.stringify(entry.world)}`,
          ).toBe(true)
        }
      })

      it('names only files that are really in the package, so no injection can fail on a bad path', () => {
        const outputFolder = join(artifact, '..')
        const named: string[] = []
        for (const entry of scripts()) {
          expect(Array.isArray(entry.js) || entry.js === undefined).toBe(true)
          for (const file of (entry.js as string[] | undefined) ?? []) named.push(file)
        }
        expect(
          named.length,
          'no content-script file is named at all, so this check would pass vacuously',
        ).toBeGreaterThan(0)

        const missing = named.filter((file) => !existsSync(join(outputFolder, ...file.split('/'))))
        expect(
          missing,
          `the manifest names ${missing.join(', ')}, which is not in the built package — WXT derives ` +
            `every output name from its entrypoint's file name, so a rename lands here first. ` +
            `executeScript would fail per tab and the tab would stay dead.`,
        ).toEqual([])
      })

      it('declares the same match patterns on every entry, because the injection cannot keep them apart', () => {
        // WHY THIS IS RED WHEN IT IS RED, written for whoever meets it: you have almost certainly just
        // added a legitimate third content script for a different site, and nothing you did is wrong.
        // The problem is one level down. `activate-open-tabs.ts` builds ONE union of the match patterns
        // of ALL declared content scripts, queries the tabs matching that union, and then injects EVERY
        // declared script into EVERY tab it gets back (DD-34). The association between "which files"
        // and "which tabs" is not kept. While every entry declares the same patterns those two readings
        // are identical, which is why this has cost nothing so far.
        //
        // The moment they differ, a script is injected into a site that never declared it — and the
        // loudest example is the `MAIN`-world timedtext sniffer, which replaces `window.fetch` and
        // patches `XMLHttpRequest.prototype` in the page's own world. On a site that never asked for it
        // nothing breaks, nothing is visible and nothing errors: a silent overreach, findable only by
        // reading the injector.
        //
        // So this test does not decide anything; it stops the decision being made by accident. The full
        // argument is `DW-117`.
        const entries = scripts()
        const patternsOf = (entry: { matches?: unknown }) =>
          [...new Set(((entry.matches as string[] | undefined) ?? []).map(String))].sort()
        const nameOf = (entry: { js?: unknown }) =>
          ((entry.js as string[] | undefined) ?? ['(an entry that names no js)']).join(', ')

        const first = patternsOf(entries[0]!)
        expect(
          first.length,
          'the first content-script entry declares no match patterns at all, so this comparison would ' +
            'pass vacuously',
        ).toBeGreaterThan(0)

        for (const entry of entries.slice(1)) {
          expect(
            patternsOf(entry),
            `\`${nameOf(entry)}\` declares match patterns that differ from \`${nameOf(entries[0]!)}\`'s, ` +
              `and the injection that activates already-open tabs cannot tell the two apart: it queries ` +
              `ONE union of every declared pattern and injects EVERY declared script into EVERY tab in ` +
              `that union (DD-34, activate-open-tabs.ts). Differing patterns therefore mean at least one ` +
              `script reaching a site that never declared it — including the MAIN-world timedtext ` +
              `sniffer, which replaces window.fetch and patches XMLHttpRequest.prototype in the page's ` +
              `own world, on a page it was never meant to touch, with nothing visible and nothing ` +
              `thrown. This is a DECISION and has to be written down rather than silenced here: EITHER ` +
              `make the injector query per script and inject only that script's own files — which ` +
              `changes DD-34 and must be recorded there — OR confirm that injecting every script into ` +
              `the whole union is intended for this case, and say so. The full argument is DW-117.`,
          ).toEqual(first)
        }
      })
    },
  )
}

describe.skipIf(zipGap !== null)(`A6 — zipping the Firefox target${noted(zipGap)}`, () => {
  it('produces both the add-on zip and the sources zip AMO requires for review', () => {
    // `wxt zip -b firefox` writes two archives; Mozilla will not review the add-on without the
    // second one. The add-on archive is proven current above; the sources archive is written in the
    // same command, so its presence beside it is the whole check.
    const zips = readdirSync(outDir).filter((name) => name.endsWith('.zip'))
    expect(zips.some((name) => name.endsWith('-firefox.zip'))).toBe(true)
    expect(zips.some((name) => name.endsWith('-sources.zip'))).toBe(true)
  })
})

// ── helper: every file in the repo that can start a build ────────────────────

function repoCommandFiles(): string[] {
  const repo = fileURLToPath(new URL('../../..', import.meta.url))
  const files: string[] = []
  const add = (path: string) => {
    if (existsSync(path)) files.push(path)
  }
  add(join(repo, 'package.json'))
  const packages = join(repo, 'packages')
  if (existsSync(packages)) {
    for (const entry of readdirSync(packages)) add(join(packages, entry, 'package.json'))
  }
  for (const dir of [join(repo, 'scripts'), join(repo, '.github', 'workflows')]) {
    if (!existsSync(dir)) continue
    for (const entry of readdirSync(dir)) {
      if (/\.(mjs|js|yml|yaml)$/.test(entry)) files.push(join(dir, entry))
    }
  }
  return files
}
