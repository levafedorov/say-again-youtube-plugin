import { describe, it, expect, vi } from 'vitest'
import { createActionProjection } from './action-projection'
import {
  ACTION_BADGE_OFF,
  ACTION_BADGE_OFF_COLOR,
  ACTION_TITLE_ON,
  ACTION_TITLE_OFF,
  type ActionSurface,
} from './action-state'

// The race DD-31 was refined for, mid-track: on a cold service worker (MV3 evicts one
// within seconds, so this is the ORDINARY click) two projections of the toolbar
// indicator are asked for at almost the same instant — the worker's start, which has to
// READ the flag, and the storage watch, which already CARRIES the value the click just
// wrote. Each projection is three separate calls into the browser. Interleaved, they do
// not merely leave a stale badge: they leave a MIXED one — the badge cleared while the
// tooltip still says "SayAgain is off" — and it sits there until the next flip.
//
// The fix is that all projections run on one queue. This file is what proves it: every
// case below fires two or more projections CONCURRENTLY, which is the only way they can
// fail, and asserts on the sequence of calls the browser actually received.

/** A fake toolbar that records every call, in order, with what it was called with. */
function makeAction() {
  const calls: { method: string; details: Record<string, unknown> }[] = []
  const record = (method: string, details: Record<string, unknown>) => {
    calls.push({ method, details })
    // A real browser call is a round-trip, not a microtask. Yielding a full scheduler
    // turn is what gives an unserialized implementation the room to interleave — with
    // resolved promises the bug hides.
    return new Promise<void>((resolve) => setTimeout(resolve, 0))
  }
  const action: ActionSurface = {
    setBadgeText: (d) => record('setBadgeText', { ...d }),
    setBadgeBackgroundColor: (d) => record('setBadgeBackgroundColor', { ...d }),
    setTitle: (d) => record('setTitle', { ...d }),
  }
  /** The state the toolbar was actually left in: the last badge text and last tooltip. */
  const settled = () => ({
    badge: [...calls].reverse().find((c) => c.method === 'setBadgeText')?.details.text,
    title: [...calls].reverse().find((c) => c.method === 'setTitle')?.details.title,
  })
  return { action, calls, settled }
}

/** Let every queued projection finish. */
async function drain() {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 0))
}

describe('two answers arriving at once cannot be painted on top of each other (DD-31)', () => {
  it('the badge and the tooltip always describe the SAME state, never a mix', async () => {
    // The failure this closes, in the user's terms: they click the icon, SayAgain
    // disappears from YouTube, and the toolbar shows no badge while its tooltip still
    // reads "SayAgain is off" — a toolbar that contradicts itself until the next click.
    const { action, settled } = makeAction()
    const project = createActionProjection(action, () => {})

    project(() => true) // the worker start, projecting what it read
    project(() => false) // the watch, projecting what the click just wrote
    await drain()

    expect(settled()).toEqual({ badge: ACTION_BADGE_OFF, title: ACTION_TITLE_OFF })
  })

  it('the later trigger paints last even when its value resolves first', async () => {
    // The realistic shape of the race: the worker start has to READ storage (slow), the
    // watch already HOLDS the value (instant). Without a queue the fast one paints first
    // and the slow, older one overwrites it — the badge ends up showing the state the
    // user just left.
    const { action, settled } = makeAction()
    const project = createActionProjection(action, () => {})

    project(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      return true // the stale value the worker start read
    })
    project(() => false) // the newer truth, in hand immediately
    await drain()

    expect(settled()).toEqual({ badge: ACTION_BADGE_OFF, title: ACTION_TITLE_OFF })
  })

  it('one projection’s three browser calls are never split by another’s', async () => {
    // Order is the whole point, so it is asserted as an order and not as an end state:
    // the off projection's colour → text → title must arrive as a run, then the on
    // projection's text → title. Any interleaving is the mixed indicator.
    const { action, calls } = makeAction()
    const project = createActionProjection(action, () => {})

    project(() => false)
    project(() => true)
    await drain()

    expect(calls).toEqual([
      { method: 'setBadgeBackgroundColor', details: { color: ACTION_BADGE_OFF_COLOR } },
      { method: 'setBadgeText', details: { text: ACTION_BADGE_OFF } },
      { method: 'setTitle', details: { title: ACTION_TITLE_OFF } },
      { method: 'setBadgeText', details: { text: '' } },
      { method: 'setTitle', details: { title: ACTION_TITLE_ON } },
    ])
  })

  it('a burst of flips ends on the last one, and every call belongs to some projection', async () => {
    const { action, settled, calls } = makeAction()
    const project = createActionProjection(action, () => {})

    for (const enabled of [true, false, true, false, true, false]) project(() => enabled)
    await drain()

    expect(settled()).toEqual({ badge: ACTION_BADGE_OFF, title: ACTION_TITLE_OFF })
    // 3 calls per off projection, 2 per on projection: 3×3 + 3×2.
    expect(calls).toHaveLength(15)
  })
})

describe('a projection that fails is forgotten, not left blocking the queue (DD-31)', () => {
  it('an unreadable flag reports the error and changes nothing about the toolbar', async () => {
    // DD-31: a read that fails must leave yesterday's correct badge alone rather than
    // paint a state nobody knows to be true.
    const { action, calls } = makeAction()
    const onError = vi.fn()
    const project = createActionProjection(action, onError)

    project(() => Promise.reject(new Error('storage is unreachable')))
    await drain()

    expect(calls).toEqual([])
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it('the NEXT projection still runs after a failed one', async () => {
    // The queue is kept alive with the caught promise. Without that, one unreadable
    // projection would wedge every later one behind a rejection and the toolbar would
    // stop responding to clicks for the rest of the worker's life.
    const { action, settled } = makeAction()
    const onError = vi.fn()
    const project = createActionProjection(action, onError)

    project(() => Promise.reject(new Error('storage is unreachable')))
    project(() => false)
    await drain()

    expect(settled()).toEqual({ badge: ACTION_BADGE_OFF, title: ACTION_TITLE_OFF })
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it('a browser call that rejects is reported and does not wedge the queue either', async () => {
    const calls: string[] = []
    const onError = vi.fn()
    let failNext = true
    const action: ActionSurface = {
      setBadgeText: async ({ text }) => {
        if (failNext) {
          failNext = false
          throw new Error('the toolbar refused')
        }
        calls.push(`text:${text}`)
      },
      setBadgeBackgroundColor: async () => {},
      setTitle: async ({ title }) => {
        calls.push(`title:${title}`)
      },
    }
    const project = createActionProjection(action, onError)

    project(() => true)
    project(() => false)
    await drain()

    expect(onError).toHaveBeenCalledTimes(1)
    expect(calls).toEqual([`text:${ACTION_BADGE_OFF}`, `title:${ACTION_TITLE_OFF}`])
  })

  it('two projectors are independent queues', async () => {
    // Each worker start builds its own; one must not be able to hold up another.
    const a = makeAction()
    const b = makeAction()
    const projectA = createActionProjection(a.action, () => {})
    const projectB = createActionProjection(b.action, () => {})

    projectA(() => false)
    projectB(() => true)
    await drain()

    expect(a.settled()).toEqual({ badge: ACTION_BADGE_OFF, title: ACTION_TITLE_OFF })
    expect(b.settled()).toEqual({ badge: '', title: ACTION_TITLE_ON })
  })
})
