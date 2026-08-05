import { describe, it, expect } from 'vitest'
import {
  applyActionState,
  ACTION_BADGE_OFF,
  ACTION_BADGE_OFF_COLOR,
  ACTION_TITLE_ON,
  ACTION_TITLE_OFF,
  type ActionSurface,
} from './action-state'

// What the toolbar icon says about the state it is in — AC-99 and UX-DR-23, projected onto
// the narrow `ActionSurface` seam. Written from the acceptance criteria and that
// interface alone; the module's body has not been read.
//
// The fake below records the exact DETAILS object each call was given, not merely that the
// method was called. "setBadgeText was called" is satisfied by a call that sets the badge to
// the wrong thing, which is precisely the bug a user would report as "it says OFF while it
// is on". Each method also resolves on a later scheduler turn and marks itself settled, so
// the spec can tell "the work was started" from "the work is finished".

interface Call {
  method: 'setBadgeText' | 'setBadgeBackgroundColor' | 'setTitle'
  details: Record<string, unknown>
  settled: boolean
}

function makeAction() {
  const calls: Call[] = []

  const record = (method: Call['method'], details: Record<string, unknown>) => {
    const call: Call = { method, details, settled: false }
    calls.push(call)
    return new Promise<void>((resolve) =>
      setTimeout(() => {
        call.settled = true
        resolve()
      }, 0),
    )
  }

  const action: ActionSurface = {
    setBadgeText: (details) => record('setBadgeText', { ...details }),
    setBadgeBackgroundColor: (details) => record('setBadgeBackgroundColor', { ...details }),
    setTitle: (details) => record('setTitle', { ...details }),
  }

  const only = (method: Call['method']) => calls.filter((c) => c.method === method)

  return { action, calls, only }
}

describe('the wording and the badge the toolbar shows (AC-99, UX-DR-23)', () => {
  // These four constants are the entire user-facing vocabulary of the switch, and they are
  // the only place a swap can hide: a test that checks "setTitle was given ACTION_TITLE_OFF"
  // still passes when the two titles are defined the wrong way round. So the strings fixed
  // in UX-DR-23 are pinned literally here. Changing the wording is allowed — it is
  // Lev's text — but it must be a deliberate edit of this line, not a silent drift.

  it('the off badge reads OFF', () => {
    expect(ACTION_BADGE_OFF).toBe('OFF')
  })

  it('the off badge has a colour Chrome can paint', () => {
    expect(typeof ACTION_BADGE_OFF_COLOR).toBe('string')
    expect(ACTION_BADGE_OFF_COLOR.trim()).not.toBe('')
  })

  it('the tooltip says which state it is in, and offers the opposite one', () => {
    expect(ACTION_TITLE_ON).toBe('SayAgain is on — click to turn it off on YouTube')
    expect(ACTION_TITLE_OFF).toBe('SayAgain is off — click to turn it on')
  })

  it('the two tooltips are not the same string', () => {
    expect(ACTION_TITLE_ON).not.toBe(ACTION_TITLE_OFF)
    expect(ACTION_TITLE_ON.trim()).not.toBe('')
    expect(ACTION_TITLE_OFF.trim()).not.toBe('')
  })
})

describe('switched off: the icon carries the OFF badge and says so (AC-99, UX-DR-23)', () => {
  it('sets the badge text, the badge colour and the tooltip, each with the off value', async () => {
    const { action, only } = makeAction()

    await applyActionState(action, false)

    expect(only('setBadgeText').map((c) => c.details)).toEqual([{ text: ACTION_BADGE_OFF }])
    expect(only('setBadgeBackgroundColor').map((c) => c.details)).toEqual([{ color: ACTION_BADGE_OFF_COLOR }])
    expect(only('setTitle').map((c) => c.details)).toEqual([{ title: ACTION_TITLE_OFF }])
  })

  it('never puts the "it is on" wording on an icon that is off', async () => {
    const { action, only } = makeAction()

    await applyActionState(action, false)

    for (const call of only('setTitle')) {
      expect(call.details.title).not.toBe(ACTION_TITLE_ON)
    }
  })

  it('resolves only once the toolbar has actually been updated', async () => {
    // The worker awaits this before it is done with the click. If the promise resolved
    // while the three calls were still in flight, an error from any of them would surface
    // as an unhandled rejection with nothing on screen to explain it, and a caller that
    // sequenced work after it would race the indicator.
    const { action, calls } = makeAction()

    await applyActionState(action, false)

    expect(calls).toHaveLength(3)
    for (const call of calls) {
      expect(call.settled, `${call.method} had not finished when applyActionState resolved`).toBe(true)
    }
  })
})

describe('switched on: the badge is cleared and the tooltip says it is on (AC-99, UX-DR-23)', () => {
  it('clears the badge with an empty string rather than leaving OFF behind', async () => {
    // Chrome has no "remove the badge" call: the documented way to clear it is an empty
    // text. Anything else — omitting the call, or passing the word "ON" — leaves the user
    // looking at a badge on an extension that is running normally.
    const { action, only } = makeAction()

    await applyActionState(action, true)

    expect(only('setBadgeText').map((c) => c.details)).toEqual([{ text: '' }])
  })

  it('sets the on tooltip', async () => {
    const { action, only } = makeAction()

    await applyActionState(action, true)

    expect(only('setTitle').map((c) => c.details)).toEqual([{ title: ACTION_TITLE_ON }])
  })

  it('never writes the OFF badge while it is on', async () => {
    const { action, calls } = makeAction()

    await applyActionState(action, true)

    for (const call of calls) {
      expect(call.details.text).not.toBe(ACTION_BADGE_OFF)
      expect(call.details.title).not.toBe(ACTION_TITLE_OFF)
    }
  })

  it('resolves only once the toolbar has actually been updated', async () => {
    const { action, calls } = makeAction()

    await applyActionState(action, true)

    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) {
      expect(call.settled, `${call.method} had not finished when applyActionState resolved`).toBe(true)
    }
  })
})

describe('the projection is idempotent, which is what makes re-applying it cheap (DD-31)', () => {
  // DD-31 re-applies this at every service-worker start and again on every flip, so it runs
  // far more often than the user clicks. Two runs with the same argument must leave the
  // toolbar in the same place as one — no state accumulated between calls, no badge that
  // only clears the first time.
  //
  // What this does NOT prove is that the worker re-projects AT START: that is one line at
  // the end of `defineBackground`, and entry points are not loaded by the unit runner at
  // all. It is a manual step, in the same family as DW-84 — recorded in e2e/COVERAGE.md so
  // the two are not read as one claim.

  it('applying "on" twice ends with the same instructions as applying it once', async () => {
    const first = makeAction()
    await applyActionState(first.action, true)

    const twice = makeAction()
    await applyActionState(twice.action, true)
    const beforeSecondRun = twice.calls.length
    await applyActionState(twice.action, true)

    expect(twice.calls.slice(beforeSecondRun).map((c) => ({ method: c.method, details: c.details }))).toEqual(
      first.calls.map((c) => ({ method: c.method, details: c.details })),
    )
  })

  it('applying "off" twice ends with the same instructions as applying it once', async () => {
    const first = makeAction()
    await applyActionState(first.action, false)

    const twice = makeAction()
    await applyActionState(twice.action, false)
    const beforeSecondRun = twice.calls.length
    await applyActionState(twice.action, false)

    expect(twice.calls.slice(beforeSecondRun).map((c) => ({ method: c.method, details: c.details }))).toEqual(
      first.calls.map((c) => ({ method: c.method, details: c.details })),
    )
  })

  it('off then on then off again leaves the OFF badge showing', async () => {
    const { action, only } = makeAction()

    await applyActionState(action, false)
    await applyActionState(action, true)
    await applyActionState(action, false)

    const badgeTexts = only('setBadgeText').map((c) => c.details.text)
    expect(badgeTexts[badgeTexts.length - 1]).toBe(ACTION_BADGE_OFF)

    const titles = only('setTitle').map((c) => c.details.title)
    expect(titles[titles.length - 1]).toBe(ACTION_TITLE_OFF)
  })
})

// NOTE, deliberately not asserted:
//
// * The ORDER of the three calls. Setting the text before the colour leaves at most one
//   frame in which the OFF badge is drawn in Chrome's default colour — not something a
//   person can see, and no acceptance criterion asks for an order. Pinning one here would
//   invent a requirement and freeze a free choice.
// * Whether the badge colour is also set on the "on" path. Setting it unconditionally is
//   harmless (there is no badge to colour), so demanding either behaviour would again be
//   inventing a rule the criteria do not have.
// * What happens when one of the three calls REJECTS. Chrome can fail these while the
//   worker is being torn down. AC-99 says nothing about it and DD-31 places the recovery
//   in the caller ("a projection whose storage read fails logs and changes nothing"), so
//   the contract for a failing `ActionSurface` call is not fixed anywhere this spec could
//   test it against. Flagged to the orchestrator rather than guessed at.

// ---------------------------------------------------------------------------------------
// `resolveActionSurface()` — item B2, DD-33 decision 6.
//
// The criterion is not "the toolbar works". It is that a runtime WITHOUT the toolbar API
// costs the toolbar switch AND NOTHING ELSE. Today that failure is a `TypeError` thrown
// while the background module is being evaluated, which takes every listener registered
// after it — sync, translation, auth — down with it. So what is asserted here is that the
// resolver answers `null` instead of throwing, for every shape of "absent" there is.
//
// `browser` is WXT's auto-imported global, which under `environment: 'node'` is simply a
// global — so each case installs the runtime it wants to describe and removes it again.

import { resolveActionSurface } from './action-state'

function withBrowser<T>(value: unknown, run: () => T): T {
  const had = 'browser' in globalThis
  const previous = (globalThis as { browser?: unknown }).browser
  if (value === undefined) {
    delete (globalThis as { browser?: unknown }).browser
  } else {
    ;(globalThis as { browser?: unknown }).browser = value
  }
  try {
    return run()
  } finally {
    if (had) (globalThis as { browser?: unknown }).browser = previous
    else delete (globalThis as { browser?: unknown }).browser
  }
}

const fullAction = () => ({
  setBadgeText: async () => {},
  setBadgeBackgroundColor: async () => {},
  setTitle: async () => {},
})

describe('resolveActionSurface — the toolbar API this runtime actually has (B2)', () => {
  it('returns the API itself when the runtime has all three setters', () => {
    const action = fullAction()
    const resolved = withBrowser({ action }, () => resolveActionSurface())
    // The same object, not a wrapper: `applyActionState` and `createActionProjection` both
    // take an `ActionSurface`, so anything else would be a second seam over one API.
    expect(resolved).toBe(action)
  })

  it('the object it returns can be handed straight to applyActionState', async () => {
    const { action, only } = makeAction()
    const resolved = withBrowser({ action }, () => resolveActionSurface())
    expect(resolved).not.toBeNull()
    await applyActionState(resolved!, false)
    expect(only('setBadgeText')[0]?.details.text).toBe(ACTION_BADGE_OFF)
  })

  it('returns null — and does NOT throw — when there is no browser global at all', () => {
    // The bare `browser.action` dereference this resolver replaces is a ReferenceError
    // here, not a TypeError, and it happens at module-evaluation time.
    expect(withBrowser(undefined, () => resolveActionSurface())).toBeNull()
  })

  it('returns null when the runtime has no `action` key', () => {
    expect(withBrowser({ runtime: {}, storage: {} }, () => resolveActionSurface())).toBeNull()
  })

  it('returns null when `action` is present but not shaped like the seam', () => {
    // An MV2 runtime that exposes `browser_action` instead, or any future rename: an API
    // with the wrong shape is the same failure as a missing one, arriving one call later.
    const partial = { setBadgeText: async () => {}, setTitle: async () => {} }
    expect(withBrowser({ action: partial }, () => resolveActionSurface())).toBeNull()
  })

  it('returns null when reading `action` throws', () => {
    const hostile = {
      get action() {
        throw new Error('this runtime does not like being asked')
      },
    }
    expect(withBrowser(hostile, () => resolveActionSurface())).toBeNull()
  })

  it('is a runtime read, so two different runtimes give two different answers', () => {
    // The point of decision 6, stated as a test: a build-time constant could not do this,
    // and that is why `import.meta.env.FIREFOX` was rejected. The Chrome bundle must be
    // able to take the null branch, or no test reaches it through the real path.
    const action = fullAction()
    expect(withBrowser({ action }, () => resolveActionSurface())).toBe(action)
    expect(withBrowser({}, () => resolveActionSurface())).toBeNull()
  })
})
