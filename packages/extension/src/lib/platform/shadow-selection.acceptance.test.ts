// The shadow-selection seam, written from the acceptance criteria alone (§13.6, DD-33
// decision 5): the divergence has ONE home, and that home verifies its answer rather than
// assuming it.
//
// The criterion, in the user's terms: a person drags across two words of the subtitle
// strip and the phrase they see highlighted is the phrase that gets captured. When the
// browser cannot honestly tell us what is selected INSIDE our strip, the answer must be
// "nothing" — never a phrase read out of some other part of the page.
//
// So the two things worth testing are not "does it return a selection" but:
//   1. a candidate whose range resolves OUTSIDE the requested root is REFUSED (null),
//      because that is the exact failure the seam was commissioned against — a future
//      Gecko that re-scopes `window.getSelection()` to the host would otherwise hand
//      three call sites the host's own light-DOM text as if it were the phrase;
//   2. it verifies rather than sniffs — no user-agent read, no build-time browser
//      constant, no engine name anywhere in the executable code.
//
// Everything here is duck-typed: the module's contract is `ShadowRoot | Document | null`
// in, `Selection | null` out, and node has neither. The fakes answer `contains`, which
// is what the published contract says verification is done with.
import { describe, it, expect, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { getSelectionWithin } from './shadow-selection'

// --- fakes -----------------------------------------------------------------------

/** A stand-in for a DOM node. Identity is all the verification needs. */
interface FakeNode {
  readonly label: string
}

const node = (label: string): FakeNode => ({ label })

/**
 * A selection over `at`. The same node is put on every range property the seam might
 * reasonably read (`commonAncestorContainer`, `startContainer`, `endContainer`) so the
 * test does not depend on which one the implementation picked — the ANSWER is the same
 * whichever it asks for, which is the property the criterion is about.
 */
function selectionOver(at: FakeNode | null, text = 'bravo charlie delta'): Selection {
  return {
    rangeCount: at ? 1 : 0,
    getRangeAt: (i: number) => {
      if (!at || i !== 0) throw new Error('IndexSizeError: no range at index ' + i)
      return { commonAncestorContainer: at, startContainer: at, endContainer: at }
    },
    toString: () => (at ? text : ''),
  } as unknown as Selection
}

interface RootOptions {
  /** Nodes this root reports as being inside it. */
  inside?: FakeNode[]
  /** The root's own `getSelection` — omit the key entirely to model a root that has none. */
  ownSelection?: () => Selection | null
  /** What the root's own window answers. Omit for a root with no view of its own. */
  viewSelection?: () => Selection | null
  /** Make `contains` itself throw, i.e. a root that cannot answer the question. */
  containsThrows?: boolean
}

/**
 * A root that can be asked what it contains. Both `defaultView` and
 * `ownerDocument.defaultView` point at the same fake window, so the test is indifferent
 * to which route the implementation takes to the root's own view.
 */
function rootWith(opts: RootOptions): ShadowRoot {
  const inside = new Set<unknown>(opts.inside ?? [])
  const view = opts.viewSelection ? { getSelection: opts.viewSelection } : undefined
  const root: Record<string, unknown> = {
    contains(n: unknown) {
      if (opts.containsThrows) throw new Error('contains is not available on this root')
      return inside.has(n)
    },
    defaultView: view,
    ownerDocument: { defaultView: view },
  }
  if (opts.ownSelection) root.getSelection = opts.ownSelection
  return root as unknown as ShadowRoot
}

afterEach(() => {
  vi.unstubAllGlobals()
})

// --- the two engine topologies, both of which must produce the phrase ---------------

describe('the phrase the user highlighted inside the strip', () => {
  it('comes back from the strip\'s own selection when the engine offers one (Chromium topology)', () => {
    // Chromium: `ShadowRoot.getSelection()` exists and is the only one that sees inside.
    const word = node('word-span-inside-the-reel')
    const strip = rootWith({
      inside: [word],
      ownSelection: () => selectionOver(word),
      // Chromium's window-level answer re-scopes to the host and loses the text.
      viewSelection: () => selectionOver(node('the-host-div-in-the-light-dom')),
    })

    const selection = getSelectionWithin(strip)

    expect(selection).not.toBeNull()
    expect(String(selection)).toBe('bravo charlie delta')
  })

  it('comes back from the window when the strip has no getSelection of its own (Gecko topology)', () => {
    // Firefox 151 as measured in DD-33: no `ShadowRoot.getSelection`, and the window's
    // selection DOES pierce the shadow tree.
    const word = node('word-span-inside-the-reel')
    const strip = rootWith({ inside: [word], viewSelection: () => selectionOver(word) })

    expect(String(getSelectionWithin(strip))).toBe('bravo charlie delta')
  })

  it('prefers the root\'s own view over a global window that disagrees', () => {
    const word = node('word-span-inside-the-reel')
    vi.stubGlobal('window', { getSelection: () => selectionOver(node('somewhere-else')) })
    const strip = rootWith({ inside: [word], viewSelection: () => selectionOver(word) })

    expect(String(getSelectionWithin(strip))).toBe('bravo charlie delta')
  })

  it('falls back to the global window when the root has no view of its own', () => {
    const word = node('word-span-inside-the-reel')
    vi.stubGlobal('window', { getSelection: () => selectionOver(word) })
    const strip = rootWith({ inside: [word] })

    expect(String(getSelectionWithin(strip))).toBe('bravo charlie delta')
  })
})

// --- the failure the seam exists for -------------------------------------------------

describe('a selection that does not resolve inside the strip yields NOTHING, never a wrong phrase', () => {
  it('refuses a window selection that has been re-scoped to the host (the future Gecko)', () => {
    // This is the whole reason the seam exists (DD-33). The day Gecko converges on the
    // Selection-plus-Shadow-DOM spec, `window.getSelection()` will answer with the HOST
    // element rather than the word span. The seam must return null — capture then does
    // nothing visible — instead of capturing whatever text the host happens to hold.
    const word = node('word-span-inside-the-reel')
    const host = node('the-host-div-in-the-light-dom')
    const strip = rootWith({
      inside: [word], // the host is deliberately NOT inside
      viewSelection: () => selectionOver(host, 'YouTube video description text'),
    })

    expect(getSelectionWithin(strip)).toBeNull()
  })

  it('skips a root-level candidate that resolves outside and takes the window candidate that resolves inside', () => {
    const word = node('word-span-inside-the-reel')
    const strip = rootWith({
      inside: [word],
      ownSelection: () => selectionOver(node('outside-entirely')),
      viewSelection: () => selectionOver(word),
    })

    expect(String(getSelectionWithin(strip))).toBe('bravo charlie delta')
  })

  it('returns null when there is no selection at all (rangeCount 0)', () => {
    const strip = rootWith({ ownSelection: () => selectionOver(null), viewSelection: () => selectionOver(null) })

    expect(getSelectionWithin(strip)).toBeNull()
  })

  it('returns null when every candidate answers null', () => {
    const strip = rootWith({ ownSelection: () => null, viewSelection: () => null })

    expect(getSelectionWithin(strip)).toBeNull()
  })

  it('returns null when there is no root to ask about', () => {
    expect(getSelectionWithin(null)).toBeNull()
  })

  it('returns null when the runtime offers no window at all', () => {
    const strip = rootWith({ inside: [node('word')] })

    expect(getSelectionWithin(strip)).toBeNull()
  })
})

// --- it must never throw: it runs inside mouseup and selectionchange handlers --------

describe('a broken runtime costs the phrase and nothing else', () => {
  it('survives a getSelection that throws and still uses the candidate that works', () => {
    const word = node('word-span-inside-the-reel')
    const strip = rootWith({
      inside: [word],
      ownSelection: () => {
        throw new Error('getSelection is not a function')
      },
      viewSelection: () => selectionOver(word),
    })

    expect(String(getSelectionWithin(strip))).toBe('bravo charlie delta')
  })

  it('survives a getRangeAt that throws', () => {
    const strip = rootWith({
      inside: [node('word')],
      ownSelection: () =>
        ({
          rangeCount: 1,
          getRangeAt: () => {
            throw new Error('IndexSizeError')
          },
        }) as unknown as Selection,
    })

    expect(() => getSelectionWithin(strip)).not.toThrow()
    expect(getSelectionWithin(strip)).toBeNull()
  })

  it('survives a root that cannot answer contains, and answers null rather than guessing', () => {
    const word = node('word')
    const strip = rootWith({ inside: [word], containsThrows: true, viewSelection: () => selectionOver(word) })

    expect(() => getSelectionWithin(strip)).not.toThrow()
    expect(getSelectionWithin(strip)).toBeNull()
  })

  it('survives a window whose getSelection throws', () => {
    const strip = rootWith({
      inside: [node('word')],
      viewSelection: () => {
        throw new Error('SecurityError')
      },
    })

    expect(() => getSelectionWithin(strip)).not.toThrow()
    expect(getSelectionWithin(strip)).toBeNull()
  })
})

// --- decision 5: it verifies, it does not sniff --------------------------------------

describe('the seam asks "did that work", never "who are you" (DD-33, decision 5)', () => {
  // A fitness function over the source, in the same spirit as `one-writer-boundary.test.ts`.
  // Behaviour alone cannot catch this: an implementation that branched on the user agent
  // would pass every test above on the machine that runs them, and would be wrong on the
  // day the engine it names changes its behaviour — which is precisely the event this
  // module was written for.
  const SOURCE = readFileSync(join(process.cwd(), 'src/lib/platform/shadow-selection.ts'), 'utf8')

  /** The file with block and line comments removed — comments may name engines freely. */
  const code = SOURCE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

  const FORBIDDEN: ReadonlyArray<[string, RegExp]> = [
    ['a user-agent read', /navigator|userAgent|userAgentData|\bvendor\b/i],
    ['a build-time browser constant', /import\.meta\.env\.(FIREFOX|CHROME|SAFARI|EDGE|OPERA|BROWSER)/],
    ['a browser name', /firefox|gecko|chromium|webkit|blink|safari|\bmoz\b|\bwebkit\b/i],
  ]

  for (const [what, pattern] of FORBIDDEN) {
    it(`contains no ${what} in its executable code`, () => {
      const hit = code.match(pattern)
      expect(
        hit,
        `shadow-selection.ts must verify its answer, not branch on the engine — found ${JSON.stringify(hit?.[0])}`,
      ).toBeNull()
    })
  }

  const CALL_SITES = [
    'src/components/redesign/RollingSubtitles.vue',
    'src/lib/capture/use-selection-overlay.ts',
    'src/lib/capture/use-subtitle-capture.ts',
  ]

  const executableTextOf = (rel: string) =>
    readFileSync(join(process.cwd(), rel), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '')

  it('is the ONE home for the divergence: every call site reads through the seam', () => {
    const missing = CALL_SITES.filter((rel) => !/getSelectionWithin/.test(executableTextOf(rel)))

    expect(missing, 'these call sites do not go through lib/platform/shadow-selection at all').toEqual([])
  })

  it('no call site keeps its own copy of the two-engine ??', () => {
    // The shape being outlawed is specifically the DUPLICATED FALLBACK — asking one
    // engine's API and falling back to the other's — which is what existed three times
    // over and is what a converging Gecko would silently turn into a wrong phrase.
    // A `window.getSelection()?.removeAllRanges()` that CLEARS a selection is a
    // different thing and is deliberately not caught here.
    const FALLBACK_IDIOM = /getSelection\s*(\?\.)?\([^)]*\)\s*\?\?|\?\?\s*[\w.]*window[\w.]*\.getSelection/
    const offenders = CALL_SITES.filter((rel) => FALLBACK_IDIOM.test(executableTextOf(rel)))

    expect(offenders, 'these call sites still carry their own engine fallback instead of using the seam').toEqual([])
  })
})
