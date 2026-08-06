// DD-33 decision 6, the half that unit tests of `action-state.ts` cannot reach (§13.6).
//
// `resolveActionSurface()` can be perfectly safe and the worker still die on load, because
// the defect `DW-86` describes is not in the resolver — it is in WHERE the worker reaches
// for the API. A `browser.action` dereference at module scope throws while the file is
// still being evaluated, and a file that throws mid-evaluation never reaches the listener
// registrations below the throw. The person then opens YouTube and the strip never mounts,
// signs in and nothing happens, and their cards stop syncing — one absent toolbar API
// having taken sync, translation and auth with it.
//
// No behavioural test in this repo can see that: importing the worker's entrypoint needs
// WXT's `defineBackground` and the build-time auto-imports, which the unit runner does not
// have. So it is checked as a fitness function over the source, in the same spirit as
// `one-writer-boundary.test.ts` — which is where an import-boundary rule would live if the
// project ran a linter.
//
// It sits beside the module it guards rather than beside `background.ts`, and not by
// preference: **WXT treats every top-level file in `src/entrypoints/` as an entrypoint**, so
// a `*.test.ts` placed there is compiled into the extension and `wxt prepare` fails outright
// on the `vitest` import — which takes `typecheck` down, not merely the build. The `auth/`
// specs get away with it only because they sit inside an entrypoint DIRECTORY, where WXT
// builds `index.html` and ignores everything else. What is asserted is unaffected: the
// source is read through an absolute path off `process.cwd()`.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SOURCE = readFileSync(join(process.cwd(), 'src/entrypoints/background.ts'), 'utf8')
/** Comments may discuss `browser.action` freely; only executable code is being judged. */
const CODE = SOURCE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

const occurrences = (re: RegExp) => [...CODE.matchAll(new RegExp(re.source, re.flags + 'g'))]

describe('the worker asks once whether this runtime has a toolbar, and everything derives from that', () => {
  it('resolves the toolbar API exactly once', () => {
    // "Read once into one `const`" is the criterion. Two resolutions are two answers that
    // can disagree, which is the shape this batch keeps refusing.
    expect(occurrences(/resolveActionSurface\s*\(/)).toHaveLength(1)
  })

  it('reads it into a const rather than calling it inline where it is needed', () => {
    expect(CODE).toMatch(/const\s+\w+\s*=\s*resolveActionSurface\s*\(\s*\)/)
  })
})

describe('nothing at module scope dereferences an API that may be absent', () => {
  it('every browser.action dereference sits inside defineBackground, not above it', () => {
    // Above `defineBackground` is module-evaluation time — the one place a TypeError takes
    // every listener registered afterwards with it, rather than costing one feature.
    const bodyStart = CODE.indexOf('defineBackground')
    expect(bodyStart, 'defineBackground not found — this test is looking at the wrong file').toBeGreaterThan(-1)

    const atModuleScope = occurrences(/browser\s*\.\s*action/).filter((m) => (m.index ?? 0) < bodyStart)

    expect(
      atModuleScope.map((m) => m[0]),
      'a browser.action dereference above defineBackground throws during module evaluation and takes sync, translation and auth with it',
    ).toEqual([])
  })

  it('keeps the raw browser.action dereferences down to the one named limit', () => {
    // DD-33 accepts EXACTLY one: `ActionSurface` cannot carry `onClicked` without widening
    // a type this batch fixed before fan-out, so the click registration is guarded by the
    // resolver's answer but still reaches `browser.action.onClicked` one line downstream.
    // That is deferred, not hidden — and this test is what stops "one accepted exception"
    // quietly becoming three.
    const derefs = occurrences(/browser\s*\.\s*action\s*\./).map((m) => m[0])

    expect(
      derefs.length,
      `expected at most the one accepted browser.action deref (onClicked); found ${derefs.length}`,
    ).toBeLessThanOrEqual(1)
  })

  it('the surviving dereference is the onClicked registration and nothing else', () => {
    const other = occurrences(/browser\s*\.\s*action\s*\.\s*(\w+)/)
      .map((m) => m[1])
      .filter((prop) => prop !== 'onClicked')

    expect(other, 'a browser.action property other than onClicked is being reached raw').toEqual([])
  })

  it('and that surviving dereference is GUARDED by the same const, not left bare', () => {
    // The half the three cases above cannot see. They pin that the deref is *inside*
    // `defineBackground` and that there is only *one* of it — and a bare, unguarded
    // `browser.action.onClicked.addListener(...)` satisfies both. That is the original
    // defect verbatim: on a runtime without the toolbar API it throws inside
    // `defineBackground`'s body, and every listener registered BELOW it is never
    // registered at all. Deleting the `if` was measured to leave the whole suite green
    // before this case existed, which is the `DW-89` shape — a net with the fish-sized
    // hole in it.
    const constName = /const\s+(\w+)\s*=\s*resolveActionSurface\s*\(\s*\)/.exec(CODE)?.[1]
    expect(constName, 'no const holds the resolver answer').toBeTruthy()

    const at = CODE.indexOf('browser.action.onClicked')
    expect(at, 'the onClicked registration is gone').toBeGreaterThan(-1)

    // What must stand immediately above it: a condition on the resolver's answer, with
    // nothing but whitespace between that condition's brace and the dereference.
    const above = CODE.slice(Math.max(0, at - 200), at)

    expect(
      above,
      `browser.action.onClicked is reached without first checking ${constName} — on a runtime with no toolbar API that throws inside defineBackground and costs every listener registered after it, not just the switch`,
    ).toMatch(new RegExp(String.raw`if\s*\(\s*${constName}\s*(?:!==?\s*null\s*)?\)\s*\{\s*$`))
  })
})
