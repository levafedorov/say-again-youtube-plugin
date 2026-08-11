/**
 * Re-enabling the extension brings an already-open tab back — "turning SayAgain off and on
 * again from its card in `chrome://extensions` left every already-open YouTube tab dead until a
 * reload" (AC-111, `srs.md` §4.20, FR43, A-24, DD-34).
 *
 * WRITTEN WITHOUT READING `activate-once.ts`, `activation-claim-repository.ts` OR THE
 * `onInstalled` / worker-start WIRING IN `background.ts` (DEV_RULES §13.6). Everything below
 * comes from the acceptance written before this work started, from DD-34's amended trigger
 * section, and from the fixed public interface — the type declarations of `ActivateOnceDeps`,
 * which are a contract. The module is *called*, never read.
 *
 * WHAT THIS MODULE IS FOR, in the user's terms, because every assertion aims at it. A person
 * has a YouTube video open. They go to `chrome://extensions`, switch SayAgain off and on again,
 * come back to the tab and do NOT reload it. Before this item there was no strip, no deck tab
 * and no capture in that tab, for ever, and nothing said why: re-enabling fires **no
 * `onInstalled` event of any kind** (measured in a real Chrome, 2026-08-07), so the only trigger
 * the feature had never ran.
 *
 * WHY THE DECISION IS "ONCE", AND WHY THAT IS THE HARD PART. The obvious cure — activate at every
 * worker start — is refused because MV3 **evicts the worker roughly once a minute** (measured:
 * five distinct worker instances in four minutes, each reading the previous one's claim). At that
 * rate re-injection is not waste, it is a defect the user watches happen: WXT's single-instance
 * handshake tears the live content script down and mounts a fresh one, so the subtitle strip and
 * the deck tab blink away and back, every Pinia store re-hydrates, the transcript empties, and the
 * fresh mount's auto-caption request flickers YouTube's own CC button. Dozens of times an hour.
 *
 * So the trigger is "the FIRST activation of this enable session", and the browser's `session:`
 * storage is what names an enable session — it survives worker eviction and is cleared by
 * disable→enable and by a browser restart. That storage is behind `claimActivation()`, which is a
 * test-and-set: `true` means THIS call took the slot.
 *
 * WHY THERE ARE TWO ENTRY POINTS AND NOT ONE, since half this file is about them not colliding.
 * Whether the browser clears that storage on an **update** is documented and could NOT be measured
 * (a side-loaded build cannot be updated). A claim-only design bets the install-and-update case
 * on that one unverified sentence: if it is wrong, the claim is found on an update, the work is skipped, and
 * the original defect returns silently. So `onInstalled` stays live as a second entry point and
 * install/update is treated as a positive signal — it activates even when the claim is already
 * there. Exactly one run under either reading of the documentation. That is what the third group
 * below is: the case nothing could measure end to end.
 *
 * WHAT IS NOT HERE, deliberately. That `onInstalled` fires at all and carries `install` / `update`
 * — no unit test can dispatch it and Playwright can neither install nor update an extension
 * (`DW-90`). That a disable→enable really clears `session:` storage, that eviction really preserves
 * it, and that a browser restart really clears it — those are the BROWSER's behaviour, already
 * measured by hand in a real Chrome; a test of them here would only assert this file's own fake.
 * What is tested is the decision taken on top of those facts.
 *
 * REAL TIMERS, ON PURPOSE. The grace delay is asserted through real time and the exported
 * `ACTIVATION_TRIGGER_GRACE_MS`, never a hardcoded number and never a faked clock: how the wait is
 * implemented is not this file's business, and a fake clock would quietly pass a wait built out of
 * something the fake does not patch.
 *
 * WHAT THAT COSTS, measured rather than guessed at, because an earlier version of this line said
 * "about a second" and was wrong by a factor of eighteen: **this file runs for about 18 seconds**,
 * and it is the slowest file in the extension's suite by an order of magnitude (the next is under
 * 400 ms). Nearly every case pays one grace, and four of them pay several — the ten-call loop
 * alone is 3.4 s and the five-instance loop 1.7 s. The bill is worth paying, because a faked clock
 * here would assert against the fake instead of against the wait, and the wait is the whole
 * subject. But it is named at its real size so that nobody later reads "about a second" and
 * concludes the suite got slow somewhere else.
 */
import { describe, expect, it } from 'vitest'

import {
  createActivateOnce,
  type ActivateOnceDeps,
  type ActivationTrigger,
} from './activate-once'
import { ACTIVATION_TRIGGER_GRACE_MS } from '../tuning'

const WORKER_START: ActivationTrigger = 'first-worker-start-since-enable'

/** Lets every queued microtask run, without granting the code under test any TIME. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise<void>((resolve) => setImmediate(resolve))
}

/** Real time, a comfortable margin past the grace. */
function afterTheGrace(): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, ACTIVATION_TRIGGER_GRACE_MS + 80))
}

interface Deferred {
  promise: Promise<void>
  resolve: () => void
  reject: (err: unknown) => void
}

function deferred(): Deferred {
  let resolve!: () => void
  let reject!: (err: unknown) => void
  const promise = new Promise<void>((res, rej) => {
    resolve = () => res()
    reject = rej
  })
  return { promise, resolve, reject }
}

/**
 * The browser's `session:` storage, standing in for the one thing this whole design rests on: a
 * slot that OUTLIVES the worker and dies with the enable session. Handing the same object to two
 * `startWorker()` calls is how "the worker was evicted and came back" is written here; handing a
 * new one is a disable→enable.
 */
interface EnableSession {
  claim: string | null
}

interface HarnessOptions {
  /** Pre-seeded claim — a previous worker of this same enable session already did the work. */
  session?: EnableSession
  /** Overrides the claim seam entirely, for the failure cases. */
  claim?: (session: EnableSession) => Promise<boolean>
  /** Runs after the activation has been RECORDED, so a held-open activation is still visible. */
  activate?: (trigger: ActivationTrigger) => Promise<void>
}

interface Harness {
  session: EnableSession
  /** `claim` and `activate:<trigger>` in the order the seam was asked for them. */
  order: string[]
  /** The triggers `activate` was called with, in order. One entry per activation. */
  activated: ActivationTrigger[]
  errors: Array<{ err: unknown; trigger: ActivationTrigger }>
  claimCount: () => number
  /** A fresh worker instance over the SAME enable session — what an eviction produces. */
  startWorker: () => (trigger: ActivationTrigger) => Promise<void>
}

function enableSession(options: HarnessOptions = {}): Harness {
  const session: EnableSession = options.session ?? { claim: null }
  const order: string[] = []
  const activated: ActivationTrigger[] = []
  const errors: Array<{ err: unknown; trigger: ActivationTrigger }> = []
  let claims = 0

  /**
   * A faithful test-and-set over that storage, and deliberately slower than it needs to be: the
   * read and the write are separated by a real scheduler turn, so a check-then-write that is not
   * serialised genuinely loses the race here instead of passing by accident.
   */
  const takeTheSlot = async (): Promise<boolean> => {
    await new Promise<void>((resolve) => setImmediate(resolve))
    if (session.claim !== null) return false
    session.claim = new Date().toISOString()
    return true
  }

  const startWorker = () => {
    const deps: ActivateOnceDeps = {
      claimActivation: () => {
        claims += 1
        order.push('claim')
        return options.claim ? options.claim(session) : takeTheSlot()
      },
      activate: async (trigger) => {
        order.push(`activate:${trigger}`)
        activated.push(trigger)
        if (options.activate) await options.activate(trigger)
      },
      onError: (err, trigger) => errors.push({ err, trigger }),
    }
    return createActivateOnce(deps)
  }

  return { session, order, activated, errors, claimCount: () => claims, startWorker }
}

/** Runs the worker-start entry point to completion, grace included. */
async function runWorkerStart(
  activateOnce: (trigger: ActivationTrigger) => Promise<void>,
): Promise<void> {
  const running = activateOnce(WORKER_START)
  await afterTheGrace()
  await running
}

// ── one activation per enable session, however many worker starts ─────────────
//
// THE FAILURE THIS GROUP CATCHES, and it is the one the user would watch: activate on every worker
// start and the interface remounts in their face about once a minute — the strip and the deck tab
// blink, the stores re-hydrate, and the caption toggle flickers YouTube's own CC button.

describe('the open tabs are activated once per enable session, whatever the worker does', () => {
  it('activates on the first worker start of a new enable session, recorded as a worker start', async () => {
    // The disable→enable case itself, from the inside: a brand-new enable session, no claim in its
    // storage, so this start is the first one and the tabs get their content scripts.
    const h = enableSession()

    await runWorkerStart(h.startWorker())

    expect(h.activated).toEqual([WORKER_START])
    expect(h.session.claim, 'the slot was not claimed, so the next revival will inject again').not.toBeNull()
    expect(h.errors).toEqual([])
  })

  it('declines a second call on the same worker — the interface is not remounted', async () => {
    const h = enableSession()
    const activateOnce = h.startWorker()

    await runWorkerStart(activateOnce)
    await runWorkerStart(activateOnce)

    expect(
      h.activated,
      'the same worker activated twice — every open tab is torn down and remounted in front of the user',
    ).toEqual([WORKER_START])
  })

  it('activates once across ten calls on one worker', async () => {
    const h = enableSession()
    const activateOnce = h.startWorker()

    for (let i = 0; i < 10; i++) await runWorkerStart(activateOnce)

    expect(h.activated).toEqual([WORKER_START])
  })

  it('declines in a LATER worker instance of the same enable session — the claim outlives the worker', async () => {
    // This is the measured fact the design is built on, expressed as a decision: MV3 killed the
    // worker and started a new one, and the new one must find the previous one's claim. Get this
    // wrong and the remount happens roughly once a minute for as long as the tab is open.
    const h = enableSession()

    await runWorkerStart(h.startWorker())
    await runWorkerStart(h.startWorker())

    expect(h.activated).toEqual([WORKER_START])
  })

  it('activates once across five worker instances in one enable session', async () => {
    // Five instances in four minutes is what was actually measured on a real Chrome. If any of the
    // four revivals injects, the user sees it.
    const h = enableSession()

    for (let i = 0; i < 5; i++) await runWorkerStart(h.startWorker())

    expect(h.activated, `five revivals produced ${h.activated.length} activations`).toEqual([
      WORKER_START,
    ])
  })

  it('activates again in a NEW enable session — off and on from the card is a new session', async () => {
    // The whole item in two lines. The first session claimed its slot; switching the extension off
    // and on gives the next worker a storage with nothing in it, and that is what must run.
    const first = enableSession()
    await runWorkerStart(first.startWorker())

    const second = enableSession() // a fresh `session:` storage — the browser cleared the old one
    await runWorkerStart(second.startWorker())

    expect(second.activated).toEqual([WORKER_START])
  })
})

// ── the two entry points never both do the work ───────────────────────────────
//
// `onInstalled` arrives 1–2 ms after module evaluation, so the two paths race BY CONSTRUCTION.
// Whichever wins, the injection happens once — a second run is a teardown-and-remount of every
// open YouTube tab, which is the same visible defect as the every-start trigger, only rarer and
// therefore harder to report.

describe('the install event and the first worker start cannot both activate', () => {
  it('runs once when the install event arrives first, and records it as an install', async () => {
    const h = enableSession()
    const activateOnce = h.startWorker()

    await activateOnce('install')
    await runWorkerStart(activateOnce)

    expect(h.activated).toEqual(['install'])
  })

  it('runs once when the worker-start path started first and the install event lands inside the grace', async () => {
    // The ordinary install: the module is evaluated, the worker-start path begins waiting, and
    // `onInstalled` lands a millisecond later. One activation, and it is recorded as an INSTALL —
    // which is the reason the grace exists at all.
    const h = enableSession()
    const activateOnce = h.startWorker()

    const workerStart = activateOnce(WORKER_START)
    await settle()
    expect(h.activated, 'the worker-start path acted before the grace could let the install win').toEqual([])

    await activateOnce('install')
    expect(h.activated).toEqual(['install'])

    await afterTheGrace()
    await workerStart

    expect(
      h.activated,
      'the worker-start path activated as well after its grace — every open tab was injected twice',
    ).toEqual(['install'])
  })

  it('runs once when the worker-start path finished BEFORE the install event arrived', async () => {
    // The other ordering, and the one where an unconditional `onInstalled` handler shows itself:
    // install/update is a positive signal, but not a licence to inject on top of an activation this
    // same worker has already done.
    const h = enableSession()
    const activateOnce = h.startWorker()

    await runWorkerStart(activateOnce)
    expect(h.activated).toEqual([WORKER_START])

    await activateOnce('install')

    expect(
      h.activated,
      'the install path injected on top of an activation this worker had already done',
    ).toEqual([WORKER_START])
  })

  it('runs once when both are fired in the same tick and the activation is still in flight', async () => {
    // The inner window: two callers one microtask apart, with the first activation held open so the
    // window is as wide as it can be. Both must not inject.
    //
    // WHAT THIS ACTUALLY PINS, established by mutating the implementation rather than by reading it
    // (review, 2026-08-07), because the obvious reading is wrong. Moving the "already done" flag to
    // AFTER the injection finishes leaves this test GREEN — so it does not pin the flag's placement.
    // It pins the SERIALISATION: with the two callers on one chain, no second caller can be inside
    // the body while the first is still there, whichever side of the await the flag is set on.
    // Remove the chain and this case goes red. Both properties are worth having, and only one of
    // them is checked here, so the flag's placement rests on the argument in the implementation
    // rather than on this assertion.
    const gate = deferred()
    const h = enableSession({ activate: () => gate.promise })
    const activateOnce = h.startWorker()

    const both = Promise.all([activateOnce('install'), activateOnce(WORKER_START)])
    await settle()

    expect(
      h.activated,
      'a second activation started while the first was still running — two injections into every tab',
    ).toEqual(['install'])

    gate.resolve()
    await afterTheGrace()
    await both

    expect(h.activated).toEqual(['install'])
  })

  it('treats an update exactly like an install, in both orderings', async () => {
    const updateFirst = enableSession()
    const a = updateFirst.startWorker()
    await a('update')
    await runWorkerStart(a)
    expect(updateFirst.activated).toEqual(['update'])

    const workerFirst = enableSession()
    const b = workerFirst.startWorker()
    const running = b(WORKER_START)
    await settle()
    await b('update')
    await afterTheGrace()
    await running
    expect(workerFirst.activated).toEqual(['update'])
  })

  it('runs once for two lifecycle reasons in the same tick, with the activation held open', async () => {
    // The inner window with no grace involved on either side, which is the strictest form of it:
    // both callers act immediately, one microtask apart, while the first activation is still in
    // flight. Same caveat as the case above, measured the same way: what keeps this green is the
    // serialised chain, not where the "already done" flag is set relative to the await.
    const gate = deferred()
    const h = enableSession({ activate: () => gate.promise })
    const activateOnce = h.startWorker()

    const both = Promise.all([activateOnce('install'), activateOnce('update')])
    await settle()

    expect(
      h.activated,
      'two lifecycle reasons in one tick started two activations — every open tab is injected twice',
    ).toHaveLength(1)

    gate.resolve()
    await both
    await runWorkerStart(activateOnce)

    expect(h.activated).toHaveLength(1)
  })
})

// ── a claim that is not there still runs, on either path, exactly once ────────
//
// THE GROUP THE IMPLEMENTATION COULD NOT MEASURE END TO END, and the reason both entry points are
// alive. The claim can be missing because the browser cleared it (disable→enable, restart) — and it
// can be PRESENT on an update if the documented clearing does not hold. The feature has to be right
// under both readings, and neither may inject twice.

describe('the work happens exactly once whether or not the claim survived', () => {
  it('runs on a worker start that finds no claim — a fresh enable session', async () => {
    const h = enableSession({ session: { claim: null } })

    await runWorkerStart(h.startWorker())

    expect(h.activated).toEqual([WORKER_START])
  })

  it('declines on a worker start that finds a claim — an ordinary revival', async () => {
    // The two halves of the sentence that matters: a revival within a session declines, a fresh
    // session does not. This is the half that keeps the interface still.
    const h = enableSession({ session: { claim: '2026-08-07T09:00:00.000Z' } })

    await runWorkerStart(h.startWorker())

    expect(
      h.activated,
      'a revival inside an enable session activated anyway — the remount the design exists to avoid',
    ).toEqual([])
    expect(h.session.claim, 'the existing claim was overwritten').toBe('2026-08-07T09:00:00.000Z')
  })

  it('runs on an INSTALL that finds a claim already there — the update the documentation may be wrong about', async () => {
    // If `session:` storage is not cleared on an update, a claim-only design would find the claim,
    // skip, and silently bring back the original defect: the user updates SayAgain, comes back to
    // the YouTube tab they had open, and there is nothing there until they reload. Install and
    // update are therefore positive signals in their own right.
    const h = enableSession({ session: { claim: '2026-08-07T09:00:00.000Z' } })

    await h.startWorker()('install')

    expect(
      h.activated,
      'an install was skipped because a claim from before the update was still in storage — AC-111 ' +
        'returns and nothing says so',
    ).toEqual(['install'])
  })

  it('runs on an UPDATE that finds a claim already there', async () => {
    const h = enableSession({ session: { claim: '2026-08-07T09:00:00.000Z' } })

    await h.startWorker()('update')

    expect(h.activated).toEqual(['update'])
  })

  it('still runs exactly once when the claim survived the update and the worker-start path also fires', async () => {
    // Both readings of the documentation land here, from the surviving-claim side: the worker-start
    // path declines on the claim, the install path runs anyway, total one.
    const h = enableSession({ session: { claim: '2026-08-07T09:00:00.000Z' } })
    const activateOnce = h.startWorker()

    const running = activateOnce(WORKER_START)
    await settle()
    await activateOnce('install')
    await afterTheGrace()
    await running

    expect(h.activated).toEqual(['install'])
  })

  it('a later revival after an install-against-a-surviving-claim declines', async () => {
    const h = enableSession({ session: { claim: '2026-08-07T09:00:00.000Z' } })

    await h.startWorker()('install')
    await runWorkerStart(h.startWorker())

    expect(h.activated).toEqual(['install'])
  })
})

// ── the claim is taken BEFORE the work, never after ───────────────────────────

describe('the slot is claimed before anything is injected', () => {
  it('does not start the activation until the claim has been taken', async () => {
    // Deliberate, and the ordering that LOOKS more cautious is the one that produces the visible
    // defect: claim afterwards and a crash mid-run leaves the slot open, so the next revival — about
    // one a minute — injects into a page that already holds our code and remounts the interface in
    // front of the user. Claiming first means a crash costs that tab its activation, which is exactly
    // the floor that existed before this feature.
    const claimGate = deferred()
    const h = enableSession({ claim: () => claimGate.promise.then(() => true) })

    const running = h.startWorker()('install')
    await settle()

    expect(
      h.activated,
      'the injection started while the claim was still being written — a crash now leaves the slot ' +
        'open and the next revival remounts every tab',
    ).toEqual([])
    expect(h.order).toEqual(['claim'])

    claimGate.resolve()
    await running

    expect(h.order).toEqual(['claim', 'activate:install'])
  })

  it('does not activate at all when the claim is declined', async () => {
    const h = enableSession({ claim: async () => false })

    await runWorkerStart(h.startWorker())

    expect(h.activated).toEqual([])
  })

  it('leaves the slot claimed when the activation crashes — the next revival does NOT retry', async () => {
    // The consequence of the ordering above, pinned so a later "safer-looking" reversal is a red
    // test. The user's tab stays inert until they reload, which is where they were before this
    // feature; the alternative is an interface that tears itself down and rebuilds itself every
    // minute, which is worse and much harder to report.
    const boom = new Error('Cannot access contents of the page.')
    const h = enableSession({ activate: () => Promise.reject(boom) })

    await h.startWorker()('install')

    expect(h.activated).toEqual(['install'])
    expect(h.errors).toEqual([{ err: boom, trigger: 'install' }])
    expect(h.session.claim, 'the slot was left open after a crash mid-activation').not.toBeNull()

    await runWorkerStart(h.startWorker())

    expect(
      h.activated,
      'a crashed activation was retried on the next worker start — that is a remount once a minute ' +
        'for as long as the failure lasts',
    ).toEqual(['install'])
  })
})

// ── the grace delay, by its purpose rather than by its length ─────────────────

describe('the grace delay exists so an install is recorded as an install', () => {
  it('does not act on the worker-start path before the grace has passed', async () => {
    // Without the wait, the worker-start path would win the race it is meant to lose: `onInstalled`
    // arrives 1–2 ms after module evaluation, so an install would be recorded as an ordinary worker
    // start. Nothing breaks for the user; the activation log then misdescribes every install, and
    // that log is the only account of this path anybody will ever read.
    const h = enableSession()

    const running = h.startWorker()(WORKER_START)
    await settle()

    expect(h.activated, 'the worker-start path acted immediately — there is no room for the event').toEqual([])

    await afterTheGrace()
    await running
  })

  it('acts on its own once the grace has passed and no event arrived', async () => {
    // The disable→enable case: there is no event coming, ever, so the wait must END. A wait that
    // never resolves leaves every open tab dead — the defect this item exists to fix.
    const h = enableSession()

    await runWorkerStart(h.startWorker())

    expect(h.activated).toEqual([WORKER_START])
  })

  it('does not put the install path behind the grace — the event acts at once', async () => {
    // The asymmetry is what makes the grace mean anything. If both paths waited, which one recorded
    // the trigger would be decided by the order two timers happen to be queued in, rather than by
    // the design.
    const h = enableSession()

    const running = h.startWorker()('install')
    await settle()

    expect(h.activated, 'the install path waited too, so the grace decides nothing').toEqual(['install'])

    await running
  })

  it('is a small positive delay a person cannot notice', async () => {
    // Pinned as a property, not a value: it has to be long enough for an event 1–2 ms away, and
    // short enough to stay inside AC-111's promise that the strip appears within a couple of
    // seconds of switching to the tab.
    expect(ACTIVATION_TRIGGER_GRACE_MS).toBeGreaterThan(0)
    expect(Number.isFinite(ACTIVATION_TRIGGER_GRACE_MS)).toBe(true)
    expect(
      ACTIVATION_TRIGGER_GRACE_MS,
      'a grace this long is a visible delay before the interface appears',
    ).toBeLessThan(2_000)
  })
})

// ── nothing rejects, ever ────────────────────────────────────────────────────
//
// These run from a lifecycle listener with no `catch` above them. An unhandled rejection there is
// an extension error the user cannot see and we cannot read — and its symptom is identical to the
// defect this whole item is about: a tab with nothing of ours in it.

describe('every failure leaves the promise resolved and is reported', () => {
  it('survives a claim that rejects', async () => {
    const boom = new Error('Access to storage is not allowed from this context.')
    const h = enableSession({ claim: () => Promise.reject(boom) })

    await expect(runWorkerStart(h.startWorker())).resolves.toBeUndefined()

    expect(h.errors.map((e) => e.err)).toContain(boom)
  })

  it('survives a claim that throws synchronously', async () => {
    // A seam can fail before it returns a promise at all — `browser.storage` undefined in a worker
    // that is being torn down is the everyday version.
    const boom = new Error('Cannot read properties of undefined')
    const h = enableSession({
      claim: () => {
        throw boom
      },
    })

    await expect(runWorkerStart(h.startWorker())).resolves.toBeUndefined()

    expect(h.errors.map((e) => e.err)).toContain(boom)
  })

  it('survives an activation that rejects, and names the trigger it happened on', async () => {
    const boom = new Error('No tab with id: 41.')
    const h = enableSession({ activate: () => Promise.reject(boom) })

    await expect(h.startWorker()('install')).resolves.toBeUndefined()

    expect(h.errors).toEqual([{ err: boom, trigger: 'install' }])
  })

  it('survives an activation that throws synchronously', async () => {
    const boom = new Error('scripting is undefined')
    const h = enableSession({
      activate: () => {
        throw boom
      },
    })

    await expect(h.startWorker()('update')).resolves.toBeUndefined()

    expect(h.errors).toEqual([{ err: boom, trigger: 'update' }])
  })

  it('resolves for every trigger under every one of those failures', async () => {
    const triggers: ActivationTrigger[] = ['install', 'update', WORKER_START]
    const failures: Array<[string, HarnessOptions]> = [
      ['a rejecting claim', { claim: () => Promise.reject(new Error('claim rejected')) }],
      [
        'a throwing claim',
        {
          claim: () => {
            throw new Error('claim threw')
          },
        },
      ],
      ['a rejecting activation', { activate: () => Promise.reject(new Error('activation rejected')) }],
      [
        'a throwing activation',
        {
          activate: () => {
            throw new Error('activation threw')
          },
        },
      ],
    ]

    for (const trigger of triggers) {
      for (const [name, options] of failures) {
        const h = enableSession(options)
        const running = h.startWorker()(trigger)
        await afterTheGrace()
        await expect(running, `${trigger} with ${name} rejected`).resolves.toBeUndefined()
      }
    }
  })

  it('is still usable by the other entry point after one of them failed', async () => {
    // A failure must not leave the module in a state where nothing can ever run again. It may
    // legitimately decline — the slot may have been claimed — but it must answer.
    const h = enableSession({ claim: () => Promise.reject(new Error('storage is gone')) })
    const activateOnce = h.startWorker()

    await runWorkerStart(activateOnce)

    await expect(activateOnce('install')).resolves.toBeUndefined()
  })
})
