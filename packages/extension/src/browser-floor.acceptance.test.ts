/**
 * Acceptance suite for the second half of `docs/mvp/dd.md` **DD-35**: the built bundles must not
 * call a JavaScript built-in newer than the floor the **built manifests** declare
 * (`minimum_chrome_version`, `browser_specific_settings.gecko.strict_min_version`).
 *
 * WHY THIS EXISTS. DD-35's first half — the floor derived from the manifest keys and extension
 * APIs *we* write — has always been checked by hand-written assertions in `wxt.config.test.ts` and
 * `build-targets.acceptance.test.ts`. Its second half was not checked by anything. Libraries
 * constrain the floor exactly as much as our own code and are invisible to that reasoning:
 * measured 2026-08-06, the built `content.js` and the shared Vue chunk already contain
 * `toSorted`/`toReversed`/`toSpliced` (Chrome 110) against a declared 111, put there by Vue 3.5
 * instrumenting reactive arrays, with nobody choosing it. The build target does not protect
 * against this and must not be mistaken for protection: it is Chrome 87 (Vite's default) and it
 * rewrites **syntax**, never built-in methods — which is precisely why `toSorted` survives into
 * the bundle. So the next dependency upgrade reaching for, say, `Object.groupBy` (Chrome 117)
 * would leave the manifest claiming 111, the store admitting a Chrome 113 user, and that user
 * watching the extension fail on its first mount, with no test, typecheck or lint showing
 * anything.
 *
 * WHAT IT IS NOT. A **floor check**, not a compatibility proof. It can only see what it looks for:
 * computed access (`obj['toSorted']()`), a feature-detected call, any name classified `unchecked`
 * below, and everything outside `javascript.builtins` (DOM and extension APIs — those are DD-35's
 * manifest-key half) all pass it silently. A green run means *no known-and-checkable built-in
 * above the declared floor was found in the bundle*. That gap, its target approach and its trigger
 * to revisit are `docs/mvp/considerations.md` **T-74**.
 *
 * ───────────────────────────────────────────────────────────────────────────────────────────────
 * THE FIVE DECISIONS DD-35 FIXES, RESTATED HERE BECAUSE EACH WILL OTHERWISE BE RE-TAKEN
 *
 * 1. **A test, not a script under `scripts/`.** Same shape as the two acceptance suites beside it
 *    (DD-11's fourth row): read `.output/`, compare the artifact against the age of its inputs,
 *    and **skip with a printed reason** when there is no fresh build. An absent or stale build is
 *    NO EVIDENCE — never a pass. Sharing that idiom means no CI step of its own and no second
 *    freshness convention.
 * 2. **It reads the built `.js`, not the source.** The risk is the dependency, and a dependency is
 *    only visible after bundling.
 * 3. **It reads the declared floor out of the built manifests**, never out of `wxt.config.ts`. The
 *    artifact is what ships, and the suite stays blind to the implementation it checks
 *    (DEV_RULES §13.6). A built manifest with no floor key is a FAILURE here, not a skip: an
 *    undeclared floor is one the store cannot enforce.
 * 4. **We own no version numbers.** Every name and every version comes from
 *    `@mdn/browser-compat-data`, pinned by the lockfile. A hand-written table fails silently — it
 *    misses the built-in nobody added.
 * 5. **What we own is the matcher, and it is deliberately partial.** See the maintenance rule
 *    below.
 *
 * ───────────────────────────────────────────────────────────────────────────────────────────────
 * THE ONE DEFINITION SITE, AND THE MAINTENANCE RULE THAT GOES WITH IT
 *
 * `browser-floor.builtins.json` beside this file is the **only** place the list of built-ins and
 * their Chrome/Firefox versions is written down. Nothing in this suite, in `wxt.config.ts` or in
 * any document repeats a version number from it.
 *
 * Its two halves have different owners:
 *
 *   • **The inventory — `name`, `chromeMin`, `firefoxMin` — is DERIVED**, by `deriveCandidates()`
 *     below, straight out of `@mdn/browser-compat-data`. The suite regenerates it on every run and
 *     **fails on any difference**. Nobody edits those three fields by hand; the failure message
 *     prints the rows to paste.
 *
 *   • **The verdict — `scan` or `unchecked` — is a HUMAN JUDGEMENT** and cannot be derived: BCD
 *     does not record whether a member is a static or a prototype method, and that is exactly what
 *     decides whether searching for its name in minified output is a check or is noise.
 *
 * **So the maintenance rule is: when this suite goes red saying the inventory moved, you have
 * bumped `@mdn/browser-compat-data` and it now knows about built-ins it did not know about
 * before. Add or remove the printed rows in the JSON and give every new one a verdict — `scan`
 * with a `pattern`, or `unchecked` with a `reason` saying why looking for it would be noise.
 * Never delete a row to silence the failure.** That is the whole anti-drift mechanism: a new name
 * lands in front of a human ONCE, at the bump, instead of the checked set silently widening or
 * narrowing.
 *
 * **What earns a `scan`:** only names safe to find in minified output. Statics and globals, where
 * the receiver is a global object a bundler cannot rename (`Object.groupBy`, `Array.fromAsync`,
 * `Promise.withResolvers`, `RegExp.escape`), and distinctive prototype methods (`toSorted`,
 * `toReversed`, `toSpliced`). **What earns an `unchecked`:** everything generic. The
 * Iterator-helper family owns `map`, `filter`, `take` and `find`, and a bundled Vue app is full of
 * those — matching them would report a violation in nearly every file, and a check that cries wolf
 * is a check people switch off. Each such row carries its own reason; they are the exact inventory
 * of what a better tool would have to buy us (T-74).
 *
 * ───────────────────────────────────────────────────────────────────────────────────────────────
 * BOTH ENGINES ARE COVERED, AND THEY GET DIFFERENT ANSWERS TO A RED RUN
 *
 * Chrome is scanned against `minimum_chrome_version` and Firefox against `strict_min_version`,
 * from the same data — the cost is one more loop and the exposure is identical. What differs is
 * what a human does about a red run, and that asymmetry is the decision (DD-35):
 *
 *   • **Chrome is published.** Raising `minimum_chrome_version` silently stops updates for people
 *     who already installed (`considerations.md` T-73), so a violation there is a QUESTION about
 *     the floor and not a licence to raise it. The number stays and the finding goes to Lev.
 *   • **Nothing is published on AMO.** A violation there costs no user today, so the honest
 *     response is to raise `strict_min_version` to what the bundle actually requires and move
 *     `srs.md` NFR18, CON-01, DD-33 and T-72 with it in the same commit.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// ── the classified inventory ────────────────────────────────────────────────

type Verdict = 'scan' | 'unchecked'
type Row = {
  name: string
  chromeMin: string | null
  firefoxMin: string | null
  verdict: Verdict
  pattern?: string
  reason?: string
}

const packageRoot = fileURLToPath(new URL('..', import.meta.url))
const repoRoot = fileURLToPath(new URL('../../..', import.meta.url))
const INVENTORY_FILE = fileURLToPath(new URL('./browser-floor.builtins.json', import.meta.url))

/**
 * Read, not imported. `resolveJsonModule` is not on in this package's tsconfig and turning it on
 * to load one data file would be a change to a shared compiler setting for the sake of a test.
 */
const inventory = JSON.parse(readFileSync(INVENTORY_FILE, 'utf8')) as Row[]

// ── the derivation: our only reading of @mdn/browser-compat-data ─────────────

/**
 * The candidate baselines. **Constants on purpose, and deliberately BELOW both declared floors.**
 *
 * The alternative — deriving the inventory from the floors themselves — makes the committed file
 * churn every time a floor moves, and quietly *shrinks* the checked set on a raise. Fixed
 * baselines a few releases under each floor keep the file stable, keep everything that could
 * possibly be a violation inside the inventory, and keep the `toSorted` family (Chrome 110,
 * Firefox 115) visible in it as a scanned name that simply is not a violation today.
 *
 * A test below asserts each baseline is still at or below its engine's declared floor. If a floor
 * were ever lowered past a baseline the inventory would be incomplete, and that must be loud.
 */
const CHROME_BASELINE = '105'
const FIREFOX_BASELINE = '120'

/** Numeric, segment by segment. `parseFloat` would read "115.1.2" as 115.1 and "128.0" as 128. */
function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d < 0 ? -1 : 1
  }
  return 0
}

type Support = { version_added?: unknown; flags?: unknown; prefix?: unknown; alternative_name?: unknown }
type Compat = { __compat?: { support?: Record<string, Support | Support[]> } }

/**
 * The version an engine first shipped a name in, or `null` when it never shipped it plainly.
 *
 * `null` is returned for a flagged, prefixed or renamed implementation as well as for outright
 * absence, and that is the safe direction: `null` is treated downstream as "requires a version
 * that does not exist", so such a name found in a bundle is reported rather than waved through.
 */
function versionOf(compat: Compat['__compat'], engine: string): string | null {
  const raw = compat?.support?.[engine]
  const entry = Array.isArray(raw)
    ? (raw.find((e) => !e.flags && !e.prefix && !e.alternative_name) ?? raw[0])
    : raw
  if (!entry || entry.flags || entry.prefix || entry.alternative_name) return null
  const added = entry.version_added
  return typeof added === 'string' && /^\d+(\.\d+)*$/.test(added) ? added : null
}

/**
 * Every `javascript.builtins` entry that could possibly matter, by one mechanical rule.
 *
 * The shape of the data decides the shape of the rule. BCD names a global as
 * `javascript.builtins.Object` and its members as `javascript.builtins.Object.groupBy` — with no
 * `prototype` level, so `Array.toSorted` and `Array.from` are indistinguishable by path, which is
 * why the static-versus-prototype judgement has to be a human one. Three exclusions keep the
 * inventory to real API names:
 *
 *   • deeper than a member (`Array.sort.stable_sorting`) — a detail of a member, not a name;
 *   • names that are not plain identifiers (`Symbol.@@iterator`, `serializable_object`,
 *     `symbol_as_keys`) — BCD's own sub-feature convention, never source text;
 *   • the constructor entry that repeats its global (`DisposableStack.DisposableStack`) — already
 *     covered by the global itself.
 */
function deriveCandidates(): Array<{ name: string; chromeMin: string | null; firefoxMin: string | null }> {
  const require_ = createRequire(import.meta.url)
  const bcd = JSON.parse(readFileSync(require_.resolve('@mdn/browser-compat-data'), 'utf8')) as {
    javascript: { builtins: Record<string, Record<string, unknown> & Compat> }
  }
  const IDENTIFIER = /^[A-Za-z$][A-Za-z0-9$]*$/
  const out: Array<{ name: string; chromeMin: string | null; firefoxMin: string | null }> = []

  const take = (name: string, node: Compat) => {
    if (!node.__compat) return
    const chromeMin = versionOf(node.__compat, 'chrome')
    const firefoxMin = versionOf(node.__compat, 'firefox')
    const relevant =
      (chromeMin !== null && compareVersions(chromeMin, CHROME_BASELINE) >= 0) ||
      (firefoxMin !== null && compareVersions(firefoxMin, FIREFOX_BASELINE) >= 0)
    if (relevant) out.push({ name, chromeMin, firefoxMin })
  }

  for (const [globalName, globalNode] of Object.entries(bcd.javascript.builtins)) {
    if (!IDENTIFIER.test(globalName)) continue
    take(globalName, globalNode)
    for (const [member, memberNode] of Object.entries(globalNode)) {
      if (member === '__compat' || member === globalName || !IDENTIFIER.test(member)) continue
      if (typeof memberNode !== 'object' || memberNode === null) continue
      take(`${globalName}.${member}`, memberNode as Compat)
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

// ── what actually gets searched for ─────────────────────────────────────────

type ScanEntry = { pattern: string; regex: RegExp; names: string[]; chromeMin: string | null; firefoxMin: string | null }

/**
 * The `scan` rows, grouped by pattern.
 *
 * Several names share one pattern on purpose — `Array.toSorted` and `TypedArray.toSorted` are both
 * `.toSorted(`, and `ArrayBuffer.maxByteLength` and `SharedArrayBuffer.maxByteLength` are both
 * `.maxByteLength`. A match cannot tell which of them it found, so the requirement attached to a
 * shared pattern is the **lowest** version any of its names needs. That is the conservative
 * direction: it can only ever under-report, never invent a violation out of an ambiguity.
 */
function scanPlan(): ScanEntry[] {
  const byPattern = new Map<string, ScanEntry>()
  for (const row of inventory) {
    if (row.verdict !== 'scan' || row.pattern === undefined) continue
    const existing = byPattern.get(row.pattern)
    if (existing === undefined) {
      byPattern.set(row.pattern, {
        pattern: row.pattern,
        regex: new RegExp(row.pattern),
        names: [row.name],
        chromeMin: row.chromeMin,
        firefoxMin: row.firefoxMin,
      })
      continue
    }
    existing.names.push(row.name)
    const lower = (a: string | null, b: string | null) =>
      a === null ? b : b === null ? a : compareVersions(a, b) <= 0 ? a : b
    existing.chromeMin = lower(existing.chromeMin, row.chromeMin)
    existing.firefoxMin = lower(existing.firefoxMin, row.firefoxMin)
  }
  return [...byPattern.values()]
}

const PLAN = scanPlan()

// ── the two targets, their floors and their freshness ───────────────────────

const outDir = join(packageRoot, '.output')

type Engine = 'chrome' | 'firefox'
type Target = { engine: Engine; label: string; dir: string; command: string; floorKey: string }

const TARGETS: Target[] = [
  {
    engine: 'chrome',
    label: 'Chrome',
    dir: join(outDir, 'chrome-mv3'),
    command: 'pnpm --filter @say-again/extension build',
    floorKey: 'minimum_chrome_version',
  },
  {
    engine: 'firefox',
    label: 'Firefox',
    dir: join(outDir, 'firefox-mv3'),
    command: 'pnpm --filter @say-again/extension zip:firefox',
    floorKey: 'browser_specific_settings.gecko.strict_min_version',
  },
]

/**
 * Everything that decides what ends up in a bundle: the whole application source, the config, the
 * package manifest and the lockfile — the last because a dependency bump is the exact event this
 * suite exists for, and it changes no file under `src/` at all.
 *
 * Two deliberate exclusions, both of which would otherwise make every build permanently "stale":
 * `*.test.ts` files (never bundled — and this very file is one of them, so without the exclusion
 * writing it would disable it) and the inventory JSON beside it (read by this suite, imported by
 * no production module). Everything here is STATTED, never read — a modification time is not
 * contents, and this suite stays blind to the implementation (§13.6).
 */
const BUNDLE_INPUTS = (function collect(): string[] {
  const files: string[] = []
  const walk = (dir: string) => {
    if (!existsSync(dir)) return
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry)
      if (statSync(path).isDirectory()) walk(path)
      else if (!/\.test\.(ts|mts|mjs)$/.test(entry) && path !== INVENTORY_FILE) files.push(path)
    }
  }
  walk(join(packageRoot, 'src'))
  for (const path of [
    join(packageRoot, 'wxt.config.ts'),
    join(packageRoot, 'package.json'),
    join(repoRoot, 'pnpm-lock.yaml'),
  ]) {
    if (existsSync(path)) files.push(path)
  }
  return files
})()

/** `null` when the built bundle is usable evidence; otherwise why it is not, and what to run. */
function noEvidence(target: Target): string | null {
  const manifest = join(target.dir, 'manifest.json')
  if (!existsSync(manifest)) return `nothing built yet — run \`${target.command}\``
  const builtAt = statSync(manifest).mtimeMs
  const newer = BUNDLE_INPUTS.filter((input) => statSync(input).mtimeMs > builtAt)
  if (newer.length > 0) {
    return (
      `the build predates ${newer.length} of its input file(s), starting with ${basename(newer[0]!)}, ` +
      `so it is the bundle the code USED to produce — run \`${target.command}\``
    )
  }
  return null
}

/** Every emitted script in a built bundle. `.map` files and assets are not code and are skipped. */
function bundleScripts(dir: string): string[] {
  const out: string[] = []
  const walk = (current: string) => {
    for (const entry of readdirSync(current)) {
      const path = join(current, entry)
      if (statSync(path).isDirectory()) walk(path)
      else if (path.endsWith('.js')) out.push(path)
    }
  }
  walk(dir)
  return out
}

function declaredFloor(target: Target): string | undefined {
  const manifest = JSON.parse(readFileSync(join(target.dir, 'manifest.json'), 'utf8')) as Record<string, unknown>
  if (target.engine === 'chrome') {
    const value = manifest.minimum_chrome_version
    return typeof value === 'string' ? value : undefined
  }
  const gecko = (manifest.browser_specific_settings as Record<string, Record<string, unknown>> | undefined)?.gecko
  const value = gecko?.strict_min_version
  return typeof value === 'string' ? value : undefined
}

type Finding = { file: string; name: string; requiredVersion: string; declaredFloor: string; engine: Engine }

// ── always-on: the inventory is what the compatibility data says it is ──────

/**
 * The version of `@mdn/browser-compat-data` actually resolved, and the range this package
 * declares. Kept together because the only interesting question is whether they agree.
 */
function resolvedBcd(): { installed: string; declared: string; satisfied: boolean } {
  const require_ = createRequire(import.meta.url)
  // Resolve the MAIN entry and read its sibling `package.json`, rather than resolving
  // `@mdn/browser-compat-data/package.json` directly: that subpath is not in the package's
  // `exports` map and throws ERR_PACKAGE_PATH_NOT_EXPORTED. (Same shape as the wxt binary
  // that bit `e2e/run.mjs` during this batch — a subpath a package declines to expose.)
  let dir = dirname(require_.resolve('@mdn/browser-compat-data'))
  let installed = ''
  for (let up = 0; up < 4 && !installed; up++) {
    const candidate = join(dir, 'package.json')
    if (existsSync(candidate)) {
      const pkg = JSON.parse(readFileSync(candidate, 'utf8')) as { name?: string; version?: string }
      if (pkg.name === '@mdn/browser-compat-data' && pkg.version) installed = pkg.version
    }
    dir = dirname(dir)
  }
  const declared = (
    JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      devDependencies: Record<string, string>
    }
  ).devDependencies['@mdn/browser-compat-data']!
  // Enough semver for a caret range, and deliberately no new dependency for it: same major,
  // and not older than the declared minimum.
  const nums = (v: string) => v.replace(/^[^0-9]*/, '').split('.').map(Number)
  const [iMaj = 0, iMin = 0, iPat = 0] = nums(installed)
  const [dMaj = 0, dMin = 0, dPat = 0] = nums(declared)
  const satisfied =
    iMaj === dMaj && (iMin > dMin || (iMin === dMin && iPat >= dPat))
  return { installed, declared, satisfied }
}

describe('the list of built-ins has one definition site, and it is regenerated rather than trusted', () => {
  // THIS RUNS FIRST ON PURPOSE, and it exists because of a real wrong turn (DW-143).
  // During this batch's integration the drift assertion below went red reporting four rows
  // "gone" from BCD. The inventory was fine. The worktree had simply not run `pnpm install`
  // since the dependency was added, so the suite compared against a DIFFERENT copy resolved
  // from elsewhere in the tree — the lockfile carries 8.0.10 (ours) and 8.0.8 (transitive).
  // The guard was right to go red; its MESSAGE sent the reader to edit the one file that was
  // not wrong. Answering "which data are we even reading" before "does the list match it"
  // turns that afternoon into one line.
  it('is comparing against the version of @mdn/browser-compat-data this package pins', () => {
    const { installed, declared, satisfied } = resolvedBcd()
    expect(
      satisfied,
      `@mdn/browser-compat-data resolves to ${installed}, but this package declares ${declared}.\n` +
        `Run \`pnpm install\` in this worktree. Until you do, every mismatch reported by the next\n` +
        `assertion is about the WRONG DATA, not about src/browser-floor.builtins.json — do not\n` +
        `edit that file to make this go away.`,
    ).toBe(true)
  })

  it('says exactly what @mdn/browser-compat-data says, name for name and version for version', () => {
    // THE ANTI-DRIFT MECHANISM, and the one assertion in this file that must never be weakened.
    // A dependency bump that teaches BCD about a new built-in makes this red ONCE, at the bump, and
    // a human gives the new name a verdict. Without it the checked set widens or narrows in
    // silence, which is how DD-35's rule went unenforced for a year in the first place.
    const derived = deriveCandidates()
    const committed = [...inventory]
      .map((row) => ({ name: row.name, chromeMin: row.chromeMin, firefoxMin: row.firefoxMin }))
      .sort((a, b) => a.name.localeCompare(b.name))

    const key = (r: { name: string; chromeMin: string | null; firefoxMin: string | null }) =>
      `${r.name} ${r.chromeMin} ${r.firefoxMin}`
    const committedByName = new Map(committed.map((r) => [r.name, r]))
    const derivedByName = new Map(derived.map((r) => [r.name, r]))

    const missing = derived.filter((r) => !committedByName.has(r.name))
    const gone = committed.filter((r) => !derivedByName.has(r.name))
    const moved = derived.filter((r) => {
      const c = committedByName.get(r.name)
      return c !== undefined && key(c) !== key(r)
    })

    const template = (r: { name: string; chromeMin: string | null; firefoxMin: string | null }) =>
      JSON.stringify({
        ...r,
        verdict: 'unchecked',
        reason: 'TODO — say why searching for this name in minified output would be noise, or make it `scan` with a `pattern`.',
      })

    expect(
      { missing: missing.map((r) => r.name), gone: gone.map((r) => r.name), moved: moved.map((r) => r.name) },
      `\`src/browser-floor.builtins.json\` no longer matches @mdn/browser-compat-data.\n\n` +
        `You have almost certainly bumped that package, and it now knows about built-ins it did not ` +
        `know about before. Nothing is broken; a decision is owed.\n\n` +
        (missing.length > 0
          ? `ADD these rows and give each one a verdict — \`scan\` with a \`pattern\`, or \`unchecked\` ` +
            `with a \`reason\`:\n${missing.map((r) => `  ${template(r)},`).join('\n')}\n\n`
          : '') +
        (gone.length > 0
          ? `REMOVE these rows — the data no longer lists them:\n${gone.map((r) => `  ${r.name}`).join('\n')}\n\n`
          : '') +
        (moved.length > 0
          ? `UPDATE the versions on these rows:\n` +
            moved
              .map((r) => {
                const c = committedByName.get(r.name)!
                return `  ${r.name}: chromeMin ${c.chromeMin} -> ${r.chromeMin}, firefoxMin ${c.firefoxMin} -> ${r.firefoxMin}`
              })
              .join('\n') +
            '\n\n'
          : '') +
        `NEVER delete a row to silence this. The whole point is that a new name is seen by a human ` +
        `once, at the moment of the bump.`,
    ).toEqual({ missing: [], gone: [], moved: [] })
  })

  it('gives every candidate a verdict, and every verdict what that verdict owes', () => {
    // `scan` without a pattern is a name nobody looks for while the file claims otherwise;
    // `unchecked` without a reason is the decision to give up, taken silently.
    for (const row of inventory) {
      expect(['scan', 'unchecked'], `${row.name} has verdict ${JSON.stringify(row.verdict)}`).toContain(row.verdict)
      if (row.verdict === 'scan') {
        expect(row.pattern, `${row.name} is marked \`scan\` but names no pattern to search for`).toBeTruthy()
        expect(() => new RegExp(row.pattern!), `${row.name}'s pattern is not a valid regular expression`).not.toThrow()
      } else {
        expect(row.reason, `${row.name} is marked \`unchecked\` with no reason`).toBeTruthy()
        expect(
          (row.reason ?? '').length,
          `${row.name}'s reason is too short to be one — say what would make the match noise`,
        ).toBeGreaterThan(40)
        expect(row.pattern, `${row.name} is \`unchecked\` yet carries a pattern, which is read by nothing`).toBeUndefined()
      }
    }
  })

  it('names each built-in once, so no row can be silently shadowed by another', () => {
    const seen = new Set<string>()
    const duplicates = inventory.map((r) => r.name).filter((name) => (seen.has(name) ? true : (seen.add(name), false)))
    expect(duplicates).toEqual([])
  })

  it('really does look for something — a list where everything is `unchecked` is a check in name only', () => {
    const scanned = inventory.filter((r) => r.verdict === 'scan')
    expect(scanned.length, 'no built-in is scanned at all').toBeGreaterThan(20)
    // The four DD-35 names it out loud, plus the family it measured in the bundle.
    for (const name of [
      'Object.groupBy',
      'Array.fromAsync',
      'Promise.withResolvers',
      'RegExp.escape',
      'Array.toSorted',
      'Array.toReversed',
      'Array.toSpliced',
    ]) {
      const row = inventory.find((r) => r.name === name)
      expect(row, `${name} is not in the inventory at all`).toBeTruthy()
      expect(row!.verdict, `DD-35 names ${name} as one that must be searched for`).toBe('scan')
    }
  })

  it('keeps the candidate baselines at or below the floors, or the inventory would have holes in it', () => {
    // If a floor were ever lowered past a baseline, built-ins between the two would stop being
    // candidates and stop being checked — a green run that means nothing. Loud, rather than silent.
    for (const target of TARGETS) {
      const gap = noEvidence(target)
      if (gap !== null) continue
      const floor = declaredFloor(target)
      if (floor === undefined) continue
      const baseline = target.engine === 'chrome' ? CHROME_BASELINE : FIREFOX_BASELINE
      expect(
        compareVersions(baseline, floor) <= 0,
        `the ${target.label} candidate baseline is ${baseline} but the bundle declares a floor of ` +
          `${floor}; anything introduced between the two would be missing from the inventory and ` +
          `checked by nothing. Lower the baseline in browser-floor.acceptance.test.ts and add the ` +
          `rows it brings in.`,
      ).toBe(true)
    }
  })
})

// ── the built bundles, which are the only thing that proves anything ────────
//
// THE CONDITION IS CURRENCY, NOT EXISTENCE, exactly as in the two suites beside this one. A bundle
// built before the change under test reports the built-ins of the code as it was, and in the
// unlucky case that PASSES — a stale pass being a lie. So an artifact older than any of its inputs
// is NO EVIDENCE, the suite skips, and the title says which command produces the evidence.

for (const target of TARGETS) {
  const gap = noEvidence(target)
  // Vitest's reporters do not print skipped suites, so a silent skip is indistinguishable from a
  // run. Saying it on stderr is what makes the gap visible in `pnpm test`.
  if (gap !== null) {
    console.warn(`browser-floor.acceptance: SKIPPING the built ${target.label} bundle — ${gap}`)
  }

  describe.skipIf(gap !== null)(
    `the built ${target.label} bundle calls no built-in newer than the floor it declares${
      gap === null ? '' : ` [NO EVIDENCE: ${gap}]`
    }`,
    () => {
      const floor = () => {
        const declared = declaredFloor(target)
        // Deliberately a failure and not a skip. A bundle with no floor key declares no floor at
        // all, which is DD-35's original defect — the store cannot enforce what nobody stated — and
        // it would also make every comparison below vacuous.
        expect(
          declared,
          `the built ${target.label} manifest declares no \`${target.floorKey}\`. The store can enforce ` +
            `only what the manifest states, and with no floor there every comparison in this suite ` +
            `passes vacuously (DD-35).`,
        ).toBeTruthy()
        return declared!
      }

      const findings = (): Finding[] => {
        const declared = floor()
        const found: Finding[] = []
        for (const file of bundleScripts(target.dir)) {
          const text = readFileSync(file, 'utf8')
          for (const entry of PLAN) {
            if (!entry.regex.test(text)) continue
            const required = target.engine === 'chrome' ? entry.chromeMin : entry.firefoxMin
            // `null` means the engine never shipped it plainly — a requirement no version meets.
            if (required !== null && compareVersions(required, declared) <= 0) continue
            found.push({
              file: relative(packageRoot, file),
              name: entry.names.join(' / '),
              requiredVersion: required ?? 'never shipped in this engine',
              declaredFloor: declared,
              engine: target.engine,
            })
          }
        }
        return found
      }

      it('declares a floor at all, in the artifact rather than in the config', () => {
        expect(floor()).toMatch(/^\d+(\.\d+)*$/)
      })

      it('calls no JavaScript built-in that needs a newer browser than the manifest admits', () => {
        // THE WHOLE ITEM, IN ONE ASSERTION, against the thing that ships rather than against source.
        const found = findings()
        expect(
          found,
          found.length === 0
            ? ''
            : `The built ${target.label} bundle uses ${found.length} JavaScript built-in(s) that need a ` +
              `newer browser than the manifest admits to:\n\n` +
              found
                .map(
                  (f) =>
                    `  • ${f.name} needs ${f.engine} ${f.requiredVersion}, the manifest declares ` +
                    `${f.declaredFloor} — in ${f.file}`,
                )
                .join('\n') +
              `\n\nNothing of ours necessarily changed: a dependency upgrade raises the real floor ` +
              `without a line of our code moving (DD-35). WHAT TO DO DEPENDS ON THE ENGINE, and the ` +
              `asymmetry is deliberate.\n` +
              `  • CHROME is published. Raising \`minimum_chrome_version\` silently stops updates for ` +
              `everyone already installed below the new number, with no signal to them or to us ` +
              `(T-73). So do NOT raise it to make this green: take the finding to Lev, and consider ` +
              `whether the dependency can be pinned or the call avoided instead.\n` +
              `  • FIREFOX is not published anywhere yet, so a violation costs no user today. The ` +
              `honest response is to raise \`strict_min_version\` to what the bundle actually needs ` +
              `and move srs.md NFR18, CON-01, dd.md DD-33 and considerations.md T-72 with it, in the ` +
              `same commit.`,
        ).toEqual([])
      })

      it('is really reading the bundle — the scan finds the built-ins that are known to be in it', () => {
        // THE NON-VACUITY GUARD, and it is not ceremony. Every other assertion here is satisfied by
        // finding nothing, so a broken file walk, an output folder that moved or a pattern set that
        // silently stopped compiling would all read as a clean green run. DD-35 measured that Vue 3.5
        // puts `toSorted`/`toReversed`/`toSpliced` (Chrome 110, Firefox 115) into the bundle while it
        // instruments reactive arrays; those are BELOW both declared floors, so they are not
        // violations — which makes them the perfect proof that the machinery works.
        const scripts = bundleScripts(target.dir)
        expect(scripts.length, `no .js at all under ${target.dir}`).toBeGreaterThan(0)

        const hits = scripts.flatMap((file) => {
          const text = readFileSync(file, 'utf8')
          return PLAN.filter((entry) => entry.regex.test(text)).map((entry) => entry.names.join(' / '))
        })
        expect(
          hits.length,
          `the scan read ${scripts.length} script(s) in the built ${target.label} bundle and matched ` +
            `NOTHING — not even the toSorted family Vue is known to put there. Every other assertion ` +
            `in this suite is satisfied by finding nothing, so this reads as green while checking ` +
            `nothing at all. Something is wrong with the file walk or with the patterns, not with the ` +
            `product.`,
        ).toBeGreaterThan(0)
      })
    },
  )
}
