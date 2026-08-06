import { describe, it, expect, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const MODULE_SOURCE = join(process.cwd(), 'src', 'lib', 'platform', 'shadow-selection.ts')

// `getSelectionWithin` — the one home for the shadow-selection divergence (DD-33, decision 5).
//
// The criterion is not "capture works": capture already works on both engines, which is the
// finding this seam was re-commissioned on. The criterion is HOW it works — that the answer
// is verified rather than assumed, so that an engine which stops behaving the way the seam
// hoped costs NO phrase rather than the WRONG phrase.
//
// So the cases below are written as the four engine shapes the seam has to survive, named
// for what they are, plus the two ways an engine could betray it:
//
//   Chromium today  — the root answers, the window re-scopes to the host.
//   Gecko today     — the root cannot answer, the window returns the shadow-internal range.
//   Gecko converged — neither answers inside the root. This is the case the seam exists for.
//   Neither         — nothing selected at all.
//
// Under `environment: 'node'` there is no DOM, so roots and selections are structural
// stand-ins. That costs nothing here: the module reaches a root through exactly three
// members (`getSelection`, `contains`, `defaultView`/`ownerDocument`) and a selection
// through one (`getRangeAt`), and those five are the whole of its contract with the DOM.

import { getSelectionWithin } from './shadow-selection'

/** An opaque node stand-in; roots decide what they contain by identity. */
const node = (id: string) => ({ id }) as unknown as Node

const INSIDE = node('inside-the-shadow-tree')
const HOST = node('the-light-dom-host')

/** A selection whose single range is anchored on `cac`. */
function selectionOn(cac: Node): Selection {
  return {
    getRangeAt: () => ({ commonAncestorContainer: cac }) as unknown as Range,
  } as unknown as Selection
}

/** A real `Selection` with no ranges throws rather than returning null — so does this. */
const EMPTY_SELECTION = {
  getRangeAt: () => {
    throw new DOMException('IndexSizeError')
  },
} as unknown as Selection

/**
 * A root that contains exactly the nodes it is told about, plus a window whose
 * `getSelection()` answers whatever the engine shape says it answers.
 */
function makeRoot(opts: {
  contains: Node[]
  ownSelection?: Selection | null | (() => never)
  windowSelection?: Selection | null
  noContains?: boolean
}) {
  const view = { getSelection: () => opts.windowSelection ?? null }
  const root: Record<string, unknown> = {
    defaultView: view,
    contains: (n: Node | null) => opts.contains.includes(n as Node),
  }
  if (opts.noContains) delete root.contains
  if (opts.ownSelection !== undefined) {
    root.getSelection =
      typeof opts.ownSelection === 'function' ? opts.ownSelection : () => opts.ownSelection
  }
  return root as unknown as ShadowRoot
}

afterEach(() => {
  delete (globalThis as { window?: unknown }).window
})

describe('Chromium today: the root answers and the window re-scopes to the host', () => {
  it('returns the root-scoped selection, which is the one anchored inside the tree', () => {
    const wanted = selectionOn(INSIDE)
    const root = makeRoot({
      contains: [INSIDE],
      ownSelection: wanted,
      // Chromium's document-level read comes back anchored on the HOST, which the shadow
      // root does not contain — this is exactly the value that must NOT be returned.
      windowSelection: selectionOn(HOST),
    })
    expect(getSelectionWithin(root)).toBe(wanted)
  })
})

describe('Gecko today: the root cannot answer and the window pierces the shadow tree', () => {
  it('falls through to the window selection and returns it', () => {
    const wanted = selectionOn(INSIDE)
    // No `getSelection` on the root at all — Gecko does not implement it.
    const root = makeRoot({ contains: [INSIDE], windowSelection: wanted })
    expect(getSelectionWithin(root)).toBe(wanted)
  })
})

describe('a converged Gecko: nothing resolves inside the root', () => {
  // THE CASE THIS MODULE EXISTS FOR. When the day comes that Gecko re-scopes the way the
  // specification says, the old `root.getSelection?.() ?? window.getSelection()` would hand
  // back a selection anchored on the host and the caller would read a phrase out of the
  // wrong nodes. Here it is a plain null, and the capture simply does not happen.
  it('returns null rather than a selection anchored outside the tree', () => {
    const root = makeRoot({
      contains: [INSIDE],
      ownSelection: null,
      windowSelection: selectionOn(HOST),
    })
    expect(getSelectionWithin(root)).toBeNull()
  })

  it('returns null even when the root DOES answer, if its answer is anchored outside', () => {
    // Belt and braces: the root's answer is verified too, not trusted for being the
    // root's. A Chromium that adopted the spec re-scoping would land here.
    const root = makeRoot({
      contains: [INSIDE],
      ownSelection: selectionOn(HOST),
      windowSelection: selectionOn(HOST),
    })
    expect(getSelectionWithin(root)).toBeNull()
  })
})

describe('nothing selected', () => {
  it('returns null for a selection with no range (a real one throws IndexSizeError)', () => {
    const root = makeRoot({
      contains: [INSIDE],
      ownSelection: EMPTY_SELECTION,
      windowSelection: EMPTY_SELECTION,
    })
    expect(getSelectionWithin(root)).toBeNull()
  })

  it('returns null when neither candidate produces a selection at all', () => {
    const root = makeRoot({ contains: [INSIDE], ownSelection: null, windowSelection: null })
    expect(getSelectionWithin(root)).toBeNull()
  })

  it('returns null for a null root without touching anything', () => {
    expect(getSelectionWithin(null)).toBeNull()
  })
})

describe('it never throws into the handler that called it', () => {
  it('skips a root whose getSelection throws and still finds the window answer', () => {
    const wanted = selectionOn(INSIDE)
    const root = makeRoot({
      contains: [INSIDE],
      ownSelection: () => {
        throw new Error('this engine does not like being asked')
      },
      windowSelection: wanted,
    })
    expect(getSelectionWithin(root)).toBe(wanted)
  })

  it('returns null for a root that cannot answer `contains` — unverified is never returned', () => {
    const root = makeRoot({
      contains: [INSIDE],
      noContains: true,
      windowSelection: selectionOn(INSIDE),
    })
    expect(getSelectionWithin(root)).toBeNull()
  })
})

describe('the window it asks is the root own view, not the ambient global', () => {
  it('prefers the root defaultView over globalThis.window', () => {
    const wanted = selectionOn(INSIDE)
    ;(globalThis as { window?: unknown }).window = {
      getSelection: () => selectionOn(HOST),
    }
    const root = makeRoot({ contains: [INSIDE], windowSelection: wanted })
    expect(getSelectionWithin(root)).toBe(wanted)
  })

  it('falls back to globalThis.window when the root has no view of its own', () => {
    const wanted = selectionOn(INSIDE)
    ;(globalThis as { window?: unknown }).window = { getSelection: () => wanted }
    // A root with neither `defaultView` nor `ownerDocument` — what the native-caption call
    // site's stubbed `document` looks like under `environment: 'node'`.
    const root = {
      contains: (n: Node | null) => n === INSIDE,
    } as unknown as Document
    expect(getSelectionWithin(root)).toBe(wanted)
  })
})

describe('the answer is verified, never inferred from the engine (DD-33, decision 5)', () => {
  // A fitness assertion in the shape of `one-writer-boundary.test.ts`: the decision is that
  // this seam contains NO engine test, and the cheapest way for that decision to be undone
  // is someone "simplifying" the verification into a user-agent branch or a build-time
  // constant, which every behavioural test above would still pass.
  it('the module names no browser, reads no user agent and no build-time browser flag', () => {
    const source = readFileSync(MODULE_SOURCE, 'utf8')
    // Comments explain the engines at length, deliberately. Only executable lines are checked.
    const code = source
      .split('\n')
      .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line))
      .join('\n')
    expect(code).not.toMatch(/userAgent|navigator/)
    expect(code).not.toMatch(/import\.meta\.env\.(FIREFOX|CHROME|SAFARI)/)
    expect(code).not.toMatch(/\bisFirefox\b|\bisGecko\b|\bisChromium\b/)
  })
})
