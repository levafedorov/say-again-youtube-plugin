/**
 * The in-flight latch the translation retry pass never had (DW-52, batch item B, AC-B.1…B.5).
 *
 * WRITTEN WITHOUT READING `single-flight.ts` OR THE WIRING IN `background.ts` (DEV_RULES §13.6).
 * Everything below comes from the acceptance written before the work started and from the fixed
 * public interface — `createSingleFlight({ run }): { trigger() }`. The module is *called*, never
 * read.
 *
 * WHAT THIS IS FOR, in the user's terms, because every assertion aims at it. A person saves a
 * phrase while the network is having a bad minute, so the card sits "Translating…" and the worker
 * retries it later. The retry pass is woken from four different places — a once-a-minute alarm,
 * the cards-storage watcher (which fires on the pass's OWN writes, so a pass wakes its own
 * sibling), the panel's manual Retry button, and the worker waking up — and until this item there
 * was nothing stopping two of them from running the pass at the same time. Two passes read the
 * same still-pending card, and each one sends the phrase to the paid translation vendor: the
 * translation is bought twice and used once. The two passes also write the retry bookkeeping —
 * how many attempts have been made and when the next one is due — on top of each other, so the
 * card's backoff no longer describes what actually happened.
 *
 * WHY THE FIX IS NOT SIMPLY "IGNORE THE SECOND WAKE-UP", which is the shape the analytics drain
 * uses (`analytics/drain-single-flight.test.ts`). A wake-up here usually means new work exists:
 * the watcher fires because a card was just saved. Dropping it would leave that phrase waiting
 * for the next alarm — up to a minute of "Translating…" on a card whose translation was ready to
 * be asked for. So the second wake-up is REMEMBERED, and exactly one more pass runs when the
 * current one is done, however many wake-ups arrived meanwhile. One extra pass, never N, never
 * none. That is the whole of AC-B.2 and most of this file.
 *
 * NO CLOCK ANYWHERE. Every pass is a promise this file resolves by hand, so "two wake-ups
 * overlapped" is the setup rather than a race: a red here is always the same red, whatever the
 * machine is doing. The one thing this file cannot see is whether those four wake-ups really do
 * overlap inside a browser — that is `background.ts`, which nothing can reach (its own comment
 * says so, `:620-622`) — and it is why the cost claim is proved a second time against the real
 * pass in `translation/pass-single-flight.test.ts`.
 */
import { describe, expect, it } from 'vitest'

import { createSingleFlight } from './single-flight'

/** Lets every queued job run, so a pass that was going to start has genuinely started. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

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

interface PassRig {
  /** One wake-up, from any of the four sources. */
  trigger: () => Promise<void>
  /** How many passes have STARTED since the rig was built. */
  startCount: () => number
  /** How many passes were running at the same moment, at the worst point. Must never exceed 1. */
  peakOverlap: () => number
  /** Ends the pass that is currently running, as a success. */
  finishPass: () => void
  /** Ends the pass that is currently running, as a failure. */
  failPass: (err: unknown) => void
  /** Ends every pass that has started and not yet ended. */
  finishAll: () => void
}

/**
 * A single-flight whose pass is held open by hand: `run` does not settle until this rig is told
 * to end it, so a second wake-up is GUARANTEED to arrive while the first pass is still running.
 * That window is the whole subject of the file.
 */
function passRig(options: { runThrowsSynchronously?: () => never } = {}): PassRig {
  const open: Deferred[] = []
  let started = 0
  let running = 0
  let peak = 0

  const flight = createSingleFlight({
    run: () => {
      if (options.runThrowsSynchronously) options.runThrowsSynchronously()
      started += 1
      running += 1
      peak = Math.max(peak, running)
      const d = deferred()
      open.push(d)
      return d.promise.finally(() => {
        running -= 1
      })
    },
  })

  const endCurrent = (end: (d: Deferred) => void) => {
    const d = open.shift()
    if (!d) throw new Error('the test asked to end a pass, but no pass is running')
    end(d)
  }

  return {
    trigger: () => flight.trigger(),
    startCount: () => started,
    peakOverlap: () => peak,
    finishPass: () => endCurrent((d) => d.resolve()),
    failPass: (err) => endCurrent((d) => d.reject(err)),
    finishAll: () => {
      while (open.length > 0) open.shift()!.resolve()
    },
  }
}

/** Keeps a promise's outcome without ever letting a rejection escape as an unhandled one. */
function watch(p: Promise<void>): { settled: () => boolean; outcome: () => 'pending' | 'resolved' | 'rejected' } {
  let outcome: 'pending' | 'resolved' | 'rejected' = 'pending'
  p.then(
    () => {
      outcome = 'resolved'
    },
    () => {
      outcome = 'rejected'
    },
  )
  return { settled: () => outcome !== 'pending', outcome: () => outcome }
}

// ── two wake-ups that overlap run one pass, never two at once ─────────────────
//
// AC-B.1, and the defect DW-52 was opened for: two passes over the same pending card means the
// same phrase is sent to the paid vendor twice. The user sees nothing wrong — that is what makes
// it a leak rather than a bug report.

describe('two wake-ups that overlap never run two passes at the same time', () => {
  it('a second wake-up arriving while a pass is running does not start a pass of its own', async () => {
    const rig = passRig()

    void rig.trigger()
    await settle()
    expect(rig.startCount(), 'the first wake-up did not start a pass at all').toBe(1)

    void rig.trigger()
    await settle()

    expect(
      rig.startCount(),
      'a second pass started while the first was still running — both read the same pending card ' +
        'and both pay the translation vendor for the same phrase',
    ).toBe(1)
  })

  it('ten wake-ups during one pass start no pass of their own', async () => {
    // The alarm, the watcher firing on each of the pass's own writes, a Retry press, and a worker
    // wake, several times over. However loud the wake-ups are, the pass in flight stays alone.
    const rig = passRig()

    void rig.trigger()
    await settle()
    for (let i = 0; i < 10; i++) void rig.trigger()
    await settle()

    expect(rig.startCount(), `${rig.startCount()} passes were running over one pending card`).toBe(1)
  })

  it('never has two passes in flight at once, however the wake-ups are interleaved', async () => {
    // The invariant behind AC-B.3 stated directly: the bookkeeping cannot be written by two passes
    // at once if two passes are never inside the body at once.
    const rig = passRig()

    void rig.trigger()
    await settle()
    void rig.trigger()
    void rig.trigger()
    await settle()
    rig.finishPass() // the trailing pass starts here
    await settle()
    void rig.trigger()
    void rig.trigger()
    await settle()
    rig.finishPass()
    await settle()
    rig.finishAll()
    await settle()

    expect(
      rig.peakOverlap(),
      'two passes were inside the retry pass at the same moment — each one overwrites the other’s ' +
        'attempt counter and the card’s backoff stops describing what happened',
    ).toBe(1)
  })
})

// ── the wake-up is remembered: exactly one more pass, never N, never none ─────
//
// AC-B.2. The half that is easy to get wrong in the safe-looking direction: drop the wake-up and
// nothing is broken except that a card saved during a pass waits up to a minute for the alarm,
// showing "Translating…" the whole time.

describe('a card that becomes pending during a pass is picked up by exactly one trailing pass', () => {
  it('runs exactly one more pass after the one that was interrupted', async () => {
    const rig = passRig()

    void rig.trigger()
    await settle()
    void rig.trigger() // the card saved while the pass was in the air
    await settle()

    rig.finishPass()
    await settle()

    expect(
      rig.startCount(),
      'the wake-up that arrived during the pass was dropped — the phrase saved just then waits for ' +
        'the next alarm, up to a minute of "Translating…" for nothing',
    ).toBe(2)
  })

  it('costs exactly one extra pass for ten wake-ups during one pass, not ten', async () => {
    const rig = passRig()

    void rig.trigger()
    await settle()
    for (let i = 0; i < 10; i++) void rig.trigger()
    await settle()

    rig.finishPass()
    await settle()

    expect(
      rig.startCount(),
      `ten wake-ups during one pass produced ${rig.startCount() - 1} follow-up passes — the queue of ` +
        'passes never drains and the vendor is asked again on each one',
    ).toBe(2)

    rig.finishPass()
    await settle()

    expect(rig.startCount(), 'the follow-up passes kept coming after the queue was empty').toBe(2)
  })

  it('gives a wake-up that arrives during the TRAILING pass another pass of its own', async () => {
    // The chain must not stop one short: a card saved during the second pass is in exactly the
    // position the card saved during the first pass was in, and deserves the same answer.
    const rig = passRig()

    void rig.trigger()
    await settle()
    void rig.trigger()
    await settle()
    rig.finishPass() // pass 2 begins
    await settle()
    expect(rig.startCount()).toBe(2)

    void rig.trigger() // a card saved during pass 2
    await settle()
    rig.finishPass()
    await settle()

    expect(
      rig.startCount(),
      'a card saved during the trailing pass was left waiting for the alarm — the chain stopped one ' +
        'pass short',
    ).toBe(3)
  })

  it('does not repeat a pass nobody asked to repeat', async () => {
    // The mirror of the case above and the reason this is a remembered wake-up rather than an
    // unconditional "run once more": a pass that ends with nothing new asked for is the end of it.
    // Otherwise the pass's own writes wake the pass for ever, at the vendor's expense.
    const rig = passRig()

    void rig.trigger()
    await settle()
    rig.finishPass()
    await settle()
    await settle()

    expect(
      rig.startCount(),
      'a second pass ran although no wake-up arrived during the first — the pass feeds itself and ' +
        'never stops',
    ).toBe(1)
  })

  it('starts a fresh pass at once for a wake-up that arrives after everything has settled', async () => {
    // The latch must not be sticky. If it were, the alarm a minute later would find the worker
    // permanently refusing to translate, and every pending card would sit "Translating…" for ever.
    const rig = passRig()

    const first = rig.trigger()
    await settle()
    rig.finishPass()
    await first

    void rig.trigger()
    await settle()

    expect(
      rig.startCount(),
      'a wake-up arriving after the previous pass had finished was swallowed — the latch is stuck ' +
        'closed and nothing is ever translated again',
    ).toBe(2)
  })
})

// ── a failed pass leaves the worker able to try again ────────────────────────
//
// The acceptance is SILENT about what a pass that fails should do to the latch, so this group
// pins the only behaviour that can be defended in front of a user: the network being down for one
// minute must not mean translation is dead until the extension is reloaded. A wedged latch is
// exactly the "parked for ever on Translating…" that AC-B.4 forbids, reached by a different road.

describe('a pass that fails does not leave the worker unable to ever translate again', () => {
  it('runs a pass for the next wake-up after a pass that failed', async () => {
    const rig = passRig()

    const first = watch(rig.trigger())
    await settle()
    rig.failPass(new Error('storage is gone'))
    await settle()

    expect(first.settled(), 'the wake-up whose pass failed never came back at all').toBe(true)

    void rig.trigger()
    await settle()

    expect(
      rig.startCount(),
      'the latch stayed closed after a failed pass — one bad minute of network and no card is ever ' +
        'translated again until the extension is reloaded',
    ).toBe(2)
  })

  it('still runs the trailing pass that was asked for while the failing pass was in the air', async () => {
    // A card saved during a pass that then failed is still a card the person is waiting on. The
    // failure belongs to the pass, not to the wake-up.
    const rig = passRig()

    const first = watch(rig.trigger())
    await settle()
    const second = watch(rig.trigger())
    await settle()

    rig.failPass(new Error('the backend answered 503'))
    await settle()

    expect(
      rig.startCount(),
      'the wake-up that arrived during the failed pass was thrown away with it — the phrase saved ' +
        'just then waits for the alarm',
    ).toBe(2)

    rig.finishPass()
    await settle()
    expect(first.settled() && second.settled(), 'a wake-up was left hanging after a failed pass').toBe(true)
  })

  it('survives a pass that fails before it even returns a promise', async () => {
    // A seam is free to fail synchronously — `browser.storage` being undefined in a worker that is
    // being torn down is the everyday version of it. The latch must not be taken by a pass that
    // never started.
    let boom = true
    let started = 0
    const flight = createSingleFlight({
      run: () => {
        if (boom) throw new Error('browser.storage is undefined')
        started += 1
        return Promise.resolve()
      },
    })

    // `trigger()` is free to answer this either way — a rejected promise or a throw of its own —
    // and neither is what this case is about, so both are absorbed here.
    try {
      watch(flight.trigger())
    } catch {
      /* a synchronous failure surfacing synchronously is acceptable; a wedged latch is not */
    }
    await settle()

    boom = false
    void flight.trigger()
    await settle()

    expect(
      started,
      'a pass that threw before it began left the latch taken — nothing is translated again',
    ).toBe(1)
  })
})

// ── nobody is left waiting for ever ──────────────────────────────────────────
//
// AC-B.4 from the caller's side. The manual Retry button sends a message to the worker and the
// worker's answer is the only thing the panel has to go on; a wake-up whose promise never settles
// is a Retry that never answers.

describe('every wake-up is answered, whatever the pass it was folded into did', () => {
  it('answers all ten coalesced wake-ups once the passes have finished', async () => {
    const rig = passRig()

    const watched = [watch(rig.trigger())]
    await settle()
    for (let i = 0; i < 10; i++) watched.push(watch(rig.trigger()))
    await settle()

    rig.finishPass()
    await settle()
    rig.finishPass()
    await settle()
    await settle()

    const stuck = watched.filter((w) => !w.settled()).length
    expect(stuck, `${stuck} of 11 wake-ups never came back — a Retry press that never answers`).toBe(0)
  })

  it('answers a wake-up whose pass failed rather than leaving it pending for ever', async () => {
    const rig = passRig()

    const first = watch(rig.trigger())
    await settle()
    rig.failPass(new Error('the backend answered 503'))
    await settle()
    await settle()

    expect(
      first.settled(),
      'the wake-up never came back because its pass failed — the panel waits for an answer that ' +
        'will never arrive',
    ).toBe(true)
  })

  it('does not answer a wake-up while the pass covering it is still running', async () => {
    // What the returned promise is FOR. A `trigger()` that resolves before any pass has done
    // anything is a promise that says nothing, and it makes "the card was attempted" unobservable
    // to the caller — which is the half of AC-B.4 that the acceptance leaves to the seam.
    //
    // INTERPRETATION, recorded because the acceptance does not settle it: AC-B.4 explicitly allows
    // the Retry response to mean "accepted" rather than "finished", so it does NOT decide whether a
    // coalesced wake-up is answered when the pass in flight ends or when its own trailing pass
    // ends. Both are pinned here only to the extent they agree — no answer while the covering pass
    // is still in the air.
    const rig = passRig()

    const first = watch(rig.trigger())
    await settle()
    expect(first.settled(), 'the wake-up was answered before its pass had done anything at all').toBe(false)

    const second = watch(rig.trigger())
    await settle()
    expect(
      second.settled(),
      'a coalesced wake-up was answered while the pass it was folded into was still running',
    ).toBe(false)

    rig.finishPass()
    await settle()
    expect(first.settled(), 'the wake-up was not answered even after its own pass had finished').toBe(true)

    rig.finishPass()
    await settle()
    expect(second.settled()).toBe(true)
  })
})
