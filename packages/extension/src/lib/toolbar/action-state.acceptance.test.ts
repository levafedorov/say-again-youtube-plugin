// B2 — the toolbar API is resolved, never assumed (§13.6, DD-33, decision 6).
//
// What this is really protecting, in the user's terms. `background.ts` used to reach for
// `browser.action` while the worker's module was still being evaluated. On a runtime that
// does not have it, that is a `TypeError` thrown before the file finishes loading — and it
// does not cost the toolbar switch, it costs EVERY listener registered after it. The person
// opens YouTube and the strip never appears; they sign in and nothing happens; their saved
// cards stop syncing. Nothing on screen says why. That total collapse is what `DW-86`
// described, and it is the difference between an extension that is degraded and one that
// is dead.
//
// So the single behaviour that matters here is: `resolveActionSurface()` RETURNS `null`.
// It does not throw — not for a missing API, not for a half-present one, not for a property
// getter that explodes. Every test below is a way the runtime can be unhelpful, and the
// required answer to all of them is the same.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { resolveActionSurface, applyActionState, ACTION_BADGE_OFF } from './action-state'

const noop = async () => {}

/** A `browser.action` with all three setters — what a healthy MV3 runtime offers. */
function workingAction() {
  const calls: Array<[string, unknown]> = []
  return {
    calls,
    api: {
      setBadgeText(details: { text: string }) {
        // `this` is read on purpose: a seam that copies the methods off the object without
        // binding them would break here and nowhere else.
        ;(this as { calls?: typeof calls }).calls?.push(['setBadgeText', details])
        return Promise.resolve()
      },
      setBadgeBackgroundColor(details: { color: string }) {
        ;(this as { calls?: typeof calls }).calls?.push(['setBadgeBackgroundColor', details])
        return Promise.resolve()
      },
      setTitle(details: { title: string }) {
        ;(this as { calls?: typeof calls }).calls?.push(['setTitle', details])
        return Promise.resolve()
      },
      calls,
    },
  }
}

beforeEach(() => {
  vi.unstubAllGlobals()
  delete (globalThis as Record<string, unknown>).browser
  delete (globalThis as Record<string, unknown>).chrome
})

afterEach(() => {
  vi.unstubAllGlobals()
})

// --- the healthy runtime --------------------------------------------------------------

describe('a runtime that has the toolbar API', () => {
  it('gives back a surface carrying all three setters', () => {
    const { api } = workingAction()
    vi.stubGlobal('browser', { action: api })

    const surface = resolveActionSurface()

    expect(surface).not.toBeNull()
    expect(typeof surface!.setBadgeText).toBe('function')
    expect(typeof surface!.setBadgeBackgroundColor).toBe('function')
    expect(typeof surface!.setTitle).toBe('function')
  })

  it('gives back a surface that really reaches the browser, with `this` intact', async () => {
    const { api, calls } = workingAction()
    vi.stubGlobal('browser', { action: api })

    await resolveActionSurface()!.setTitle({ title: 'hello' })

    expect(calls).toEqual([['setTitle', { title: 'hello' }]])
  })

  it('drives the real state projection end to end', async () => {
    // The resolver's answer must be usable by the thing that consumes it — otherwise the
    // seam type-checks and the badge still never appears.
    const { api, calls } = workingAction()
    vi.stubGlobal('browser', { action: api })

    await applyActionState(resolveActionSurface()!, false)

    const names = calls.map(([n]) => n)
    expect(names).toContain('setBadgeText')
    expect(names).toContain('setTitle')
    expect(calls.find(([n]) => n === 'setBadgeText')?.[1]).toEqual({ text: ACTION_BADGE_OFF })
  })
})

// --- every unhelpful runtime answers null, and none of them throws --------------------

describe('a runtime that cannot offer the toolbar API costs the switch and NOTHING else', () => {
  const UNHELPFUL: ReadonlyArray<[string, () => void]> = [
    ['there is no extension global at all', () => {}],
    ['the extension global is undefined', () => vi.stubGlobal('browser', undefined)],
    ['the extension global is null', () => vi.stubGlobal('browser', null)],
    ['there is no action key', () => vi.stubGlobal('browser', {})],
    ['action is null', () => vi.stubGlobal('browser', { action: null })],
    ['action is undefined', () => vi.stubGlobal('browser', { action: undefined })],
    ['action is an empty object — the API exists under another shape', () => vi.stubGlobal('browser', { action: {} })],
    [
      'action is the MV2 spelling and `action` itself is absent',
      () => vi.stubGlobal('browser', { browser_action: { setBadgeText: noop, setBadgeBackgroundColor: noop, setTitle: noop } }),
    ],
    [
      'only setBadgeText exists',
      () => vi.stubGlobal('browser', { action: { setBadgeText: noop } }),
    ],
    [
      'only setTitle is missing',
      () => vi.stubGlobal('browser', { action: { setBadgeText: noop, setBadgeBackgroundColor: noop } }),
    ],
    [
      'only setBadgeBackgroundColor is missing',
      () => vi.stubGlobal('browser', { action: { setBadgeText: noop, setTitle: noop } }),
    ],
    [
      'only setBadgeText is missing',
      () => vi.stubGlobal('browser', { action: { setBadgeBackgroundColor: noop, setTitle: noop } }),
    ],
    [
      'the three names exist but are not callable',
      () => vi.stubGlobal('browser', { action: { setBadgeText: 'yes', setBadgeBackgroundColor: 1, setTitle: {} } }),
    ],
    [
      'reading browser.action itself throws',
      () =>
        vi.stubGlobal('browser', {
          get action(): unknown {
            throw new Error('this API is not available in this context')
          },
        }),
    ],
    [
      'reading one of the setters throws',
      () =>
        vi.stubGlobal('browser', {
          action: {
            setBadgeText: noop,
            setBadgeBackgroundColor: noop,
            get setTitle(): unknown {
              throw new Error('permission denied')
            },
          },
        }),
    ],
    [
      'action is a proxy that throws on every read',
      () =>
        vi.stubGlobal('browser', {
          action: new Proxy(
            {},
            {
              get() {
                throw new Error('nope')
              },
            },
          ),
        }),
    ],
    ['action is a string', () => vi.stubGlobal('browser', { action: 'action' })],
    ['action is a number', () => vi.stubGlobal('browser', { action: 3 })],
  ]

  for (const [what, setup] of UNHELPFUL) {
    it(`answers null without throwing when ${what}`, () => {
      setup()

      // The throw is the whole defect. A resolver that throws here takes down the worker's
      // module evaluation, and with it sync, translation, auth and the analytics receiver.
      expect(() => resolveActionSurface()).not.toThrow()
      expect(resolveActionSurface()).toBeNull()
    })
  }
})

// --- decision 6: a runtime read, not a build-time constant ---------------------------

describe('the answer comes from the runtime, not from the build (DD-33, decision 6)', () => {
  const SOURCE = readFileSync(join(process.cwd(), 'src/lib/toolbar/action-state.ts'), 'utf8')
  const code = SOURCE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

  it('reads no build-time browser constant', () => {
    // `import.meta.env.FIREFOX` would bake the answer in, so the Chrome bundle could never
    // take the null branch and no test could reach it through the real path.
    expect(code).not.toMatch(/import\.meta\.env\.(FIREFOX|CHROME|SAFARI|EDGE|OPERA|BROWSER)/)
  })

  it('reads no user agent', () => {
    expect(code).not.toMatch(/navigator|userAgent/i)
  })

  it('resolves afresh each time it is asked, so a test can reach both branches', () => {
    // Not a cached module-scope constant: the same process must be able to see a runtime
    // with the API and one without. If this fails, the null branch is untestable and
    // therefore unproven wherever it actually matters.
    const { api } = workingAction()
    vi.stubGlobal('browser', { action: api })
    expect(resolveActionSurface()).not.toBeNull()

    vi.stubGlobal('browser', {})
    expect(resolveActionSurface()).toBeNull()
  })
})
