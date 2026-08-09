/**
 * The translation retry pass under the in-flight latch — the money half of DW-52 (batch item B,
 * AC-B.1, AC-B.2, AC-B.3, AC-B.4, AC-B.5).
 *
 * WRITTEN WITHOUT READING `single-flight.ts` OR THE WIRING IN `background.ts` (DEV_RULES §13.6).
 * The pass itself, `runRetryPass`, is the REAL one — it predates this item, it is not being
 * changed by it, and using the real one is the point: a hand-written imitation of the pass would
 * prove that the imitation cannot double-bill, which is not a fact about SayAgain. What is faked
 * here is the world around it — storage, the vendor, the alarm — and the four wake-ups.
 *
 * WHAT THE DEFECT COSTS, in the user's terms and in ours. A person saves a phrase while their
 * connection is poor. The card shows "Translating…" and the worker retries it in the background.
 * The retry pass is woken from four places at once — the once-a-minute alarm, the cards-storage
 * watcher (which fires on the pass's own writes, so a pass wakes its own sibling), the panel's
 * Retry button, and the worker waking up. Without a latch two passes run together, both read the
 * same still-pending card, and both send the same phrase to Google Translation through our
 * backend. The person sees one translation. We are billed for two, and both requests miss the
 * server-side cache at the same moment, so the cache cannot save us either. Nothing anywhere
 * reports this: the only trace is the bill.
 *
 * THE ASSERTION THAT MATTERS MOST is therefore not "one pass ran" but "the vendor was asked once
 * per phrase". Those are not the same sentence, and AC-B.2 is the reason: a wake-up that arrives
 * during a pass DOES earn a second pass, deliberately, so that a phrase saved mid-pass is not left
 * waiting a minute. That second pass is free at the vendor precisely because it re-reads storage
 * and finds the card already translated. A design that avoided the second pass instead would cost
 * the user the wait; a design that ran it without re-reading would cost the money back.
 *
 * NO CLOCK ANYWHERE. The vendor call is a promise this file releases by hand, so "the two
 * wake-ups overlapped" is the setup rather than a race.
 *
 * WHAT IS NOT HERE, and where it is instead. That the four wake-ups exist and can really overlap
 * lives in `entrypoints/background.ts`, which no test can reach (its own comment says so,
 * `:620-622`) — so the alarm rule below is a MODEL of what AC-B.5 requires of that file, not a
 * reading of it, and the wiring itself stays a review-and-manual matter. The seam's own contract —
 * coalescing, ordering, failure — is pinned separately in `lib/single-flight.test.ts`.
 */
import { describe, expect, it } from 'vitest'

import { createSingleFlight } from '../single-flight'
import { runRetryPass, BASE_BACKOFF_MS, MAX_ATTEMPTS } from './retry-pending'
import type { RetryPassDeps } from './retry-pending'
import type { StoredCard } from '../storage/card'
import type { TranslationRetryState } from '../storage/translation-retry-repository'

/** Lets every queued job run, so a pass that was going to start has genuinely started. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

const NOW = 1_000_000

function makeCard(id: string, lang: string | null = 'ru'): StoredCard {
  return {
    id,
    phrase_text: `phrase-${id}`,
    platform: 'youtube',
    video_id: 'v',
    video_title: 't',
    video_url: 'u',
    timestamp_seconds: 0,
    created_at: '2026-01-01T00:00:00.000Z',
    translation: null,
    translation_status: 'pending',
    translation_lang: lang,
  } as StoredCard
}

interface Deferred {
  promise: Promise<void>
  resolve: () => void
}

function deferred(): Deferred {
  let resolve!: () => void
  const promise = new Promise<void>((res) => {
    resolve = () => res()
  })
  return { promise, resolve }
}

interface WorldOptions {
  cards?: StoredCard[]
  retryState?: TranslationRetryState
  /** The vendor's answer. `fail` is the transient outage the backoff exists for. */
  vendor?: 'ok' | 'fail'
  /**
   * Wire the cards-storage watcher to the pass, so every card the pass writes wakes the pass
   * again — the real arrangement, and the one that makes a pass its own sibling's trigger.
   */
  watcherWakesThePass?: boolean
}

interface World {
  /** One wake-up, from any of the four sources. */
  wakeUp: () => Promise<void>
  /** The panel's Retry button: clear the card's backoff, then wake the pass (translate-message.ts). */
  pressRetry: (id: string) => Promise<void>
  /** Saves a phrase, as the capture popup does — a new pending card in storage. */
  savePhrase: (id: string) => void
  /** One entry per `POST /translate` that actually left, in order, by phrase text. */
  billed: () => string[]
  /** Releases every vendor call currently in the air, repeatedly, until the passes are done. */
  letTheNetworkAnswer: () => Promise<void>
  cards: () => StoredCard[]
  retryState: () => TranslationRetryState
  passCount: () => number
  peakOverlap: () => number
  alarm: () => Array<'armed' | 'cleared'>
}

function world(options: WorldOptions = {}): World {
  let cards: StoredCard[] = options.cards ? [...options.cards] : []
  let retryState: TranslationRetryState = options.retryState ? { ...options.retryState } : {}
  const billed: string[] = []
  const open: Deferred[] = []
  const alarm: Array<'armed' | 'cleared'> = []
  let passes = 0
  let running = 0
  let peak = 0

  const deps: RetryPassDeps = {
    // Storage hands back a fresh object on every read, which is exactly why two passes can each
    // believe they are the only one writing it.
    getPendingCards: async () =>
      structuredClone(cards.filter((c) => c.translation_status === 'pending')),
    requestTranslation: async ({ text }) => {
      billed.push(text)
      const d = deferred()
      open.push(d)
      await d.promise
      return options.vendor === 'fail'
        ? { ok: false as const, code: 'translation_unavailable' as const }
        : { ok: true as const, translation: `перевод:${text}` }
    },
    updateCard: async (id, patch) => {
      cards = cards.map((c) => (c.id === id ? { ...c, ...patch } : c))
      if (options.watcherWakesThePass) void flight.trigger()
    },
    getRetryState: async () => structuredClone(retryState),
    setRetryState: async (s) => {
      retryState = s
    },
    now: () => NOW,
  }

  const flight = createSingleFlight({
    run: async () => {
      passes += 1
      running += 1
      peak = Math.max(peak, running)
      try {
        const { pendingRemaining } = await runRetryPass(deps)
        // AC-B.5, modelled: the alarm stays armed while something is still pending and is cleared
        // when nothing is. The real decision lives in `background.ts` and is unreachable here.
        alarm.push(pendingRemaining > 0 ? 'armed' : 'cleared')
      } finally {
        running -= 1
      }
    },
  })

  return {
    wakeUp: () => flight.trigger(),
    pressRetry: (id) => {
      const next = { ...retryState }
      delete next[id]
      retryState = next
      return flight.trigger()
    },
    savePhrase: (id) => {
      cards = [...cards, makeCard(id)]
      if (options.watcherWakesThePass) void flight.trigger()
    },
    billed: () => [...billed],
    letTheNetworkAnswer: async () => {
      for (let i = 0; i < 12; i++) {
        while (open.length > 0) open.shift()!.resolve()
        await settle()
      }
    },
    cards: () => cards,
    retryState: () => retryState,
    passCount: () => passes,
    peakOverlap: () => peak,
    alarm: () => [...alarm],
  }
}

// ── the vendor is asked once per phrase, whatever wakes the pass (AC-B.1) ─────

describe('two wake-ups landing together buy one translation, not two', () => {
  it('bills one request for one pending phrase when the alarm and the watcher fire together', async () => {
    // The exact overlap DW-52 describes: a pass is running and the cards watcher fires on that
    // pass's own write, one turn later.
    const w = world({ cards: [makeCard('a')] })

    const first = w.wakeUp()
    await settle()
    const second = w.wakeUp()
    await settle()

    expect(
      w.billed(),
      'the phrase was sent to the paid translation vendor more than once for a single card — ' +
        'nothing shows the user, the only trace is the bill',
    ).toEqual(['phrase-a'])

    await w.letTheNetworkAnswer()
    await Promise.all([first, second])

    expect(w.billed(), `${w.billed().length} requests were paid for one phrase`).toEqual(['phrase-a'])
    expect(w.cards()[0].translation).toBe('перевод:phrase-a')
    expect(w.cards()[0].translation_status).toBe('done')
  })

  it('bills one request per phrase for three pending phrases and three overlapping wake-ups', async () => {
    const w = world({ cards: [makeCard('a'), makeCard('b'), makeCard('c')] })

    const all = [w.wakeUp()]
    await settle()
    all.push(w.wakeUp(), w.wakeUp())
    await settle()

    await w.letTheNetworkAnswer()
    await Promise.all(all)

    expect([...w.billed()].sort(), `${w.billed().length} requests were paid for three phrases`).toEqual([
      'phrase-a',
      'phrase-b',
      'phrase-c',
    ])
  })

  it('bills nothing extra when the pass wakes itself through the cards watcher', async () => {
    // The self-feeding case in full: the watcher is really wired, so every card the pass writes
    // wakes the pass again. It has to settle, and it has to settle without buying anything twice.
    const w = world({ cards: [makeCard('a'), makeCard('b')], watcherWakesThePass: true })

    const first = w.wakeUp()
    await w.letTheNetworkAnswer()
    await first
    await w.letTheNetworkAnswer()

    expect([...w.billed()].sort(), 'the pass paid for a phrase twice while waking itself').toEqual([
      'phrase-a',
      'phrase-b',
    ])
    expect(
      w.passCount(),
      `the pass woke itself ${w.passCount()} times over two cards — a pass that feeds itself never ` +
        'stops, and each round is another chance to pay twice',
    ).toBeLessThanOrEqual(3)
  })
})

// ── the retry bookkeeping is written by one pass at a time (AC-B.3) ───────────

describe('the attempt counter and the backoff deadline are written by one pass at a time', () => {
  it('counts exactly one attempt for the one request it paid for, when two wake-ups overlap', async () => {
    // The bookkeeping half of the leak, and the sharpest way to state it: every request we paid
    // for must be an attempt we counted. Two passes over one card pay twice and count once, so the
    // card's backoff then claims a single attempt was made when two were bought.
    const w = world({ cards: [makeCard('a')], vendor: 'fail' })

    const first = w.wakeUp()
    await settle()
    const second = w.wakeUp()
    await settle()

    await w.letTheNetworkAnswer()
    await Promise.all([first, second])

    expect(
      w.retryState()['a'].attempts,
      `the vendor was called ${w.billed().length} time(s) but ${w.retryState()['a'].attempts} attempt(s) ` +
        'were recorded — the card’s backoff no longer describes what actually happened',
    ).toBe(w.billed().length)
  })

  it('leaves one attempt and one backoff deadline after two overlapping wake-ups on a failing phrase', async () => {
    const w = world({ cards: [makeCard('a')], vendor: 'fail' })

    const first = w.wakeUp()
    await settle()
    const second = w.wakeUp()
    await settle()

    await w.letTheNetworkAnswer()
    await Promise.all([first, second])

    expect(w.retryState(), 'the two passes wrote the backoff bookkeeping on top of each other').toEqual({
      a: { attempts: 1, nextAttemptAt: NOW + BASE_BACKOFF_MS },
    })
    expect(w.cards()[0].translation_status, 'a failed translation left the card looking done').toBe(
      'pending',
    )
  })

  it('never has two passes inside the pass body at the same moment', async () => {
    const w = world({ cards: [makeCard('a'), makeCard('b')] })

    const all = [w.wakeUp()]
    await settle()
    all.push(w.wakeUp(), w.wakeUp(), w.wakeUp())
    await settle()
    await w.letTheNetworkAnswer()
    await Promise.all(all)

    expect(
      w.peakOverlap(),
      'two passes ran at once — each one reads the bookkeeping before the other has written it, ' +
        'so whichever finishes last silently erases the other',
    ).toBe(1)
  })
})

// ── a phrase saved during a pass is translated promptly (AC-B.2) ──────────────

describe('a phrase saved while a pass is running does not wait for the next alarm', () => {
  it('translates the phrase saved mid-pass on the trailing pass, and pays for it once', async () => {
    // Without the trailing pass this card sits showing "Translating…" until the once-a-minute
    // alarm — nothing is broken, the person simply waits for no reason.
    const w = world({ cards: [makeCard('a')] })

    const first = w.wakeUp()
    await settle()
    expect(w.billed()).toEqual(['phrase-a'])

    w.savePhrase('b') // saved while the first pass is waiting on the network
    const second = w.wakeUp()

    await w.letTheNetworkAnswer()
    await Promise.all([first, second])

    expect(
      w.billed(),
      'the phrase saved during the pass was never sent — it waits for the alarm, showing ' +
        '"Translating…" for up to a minute for nothing',
    ).toEqual(['phrase-a', 'phrase-b'])
    expect(w.cards().find((c) => c.id === 'b')!.translation).toBe('перевод:phrase-b')
  })

  it('translates each of ten phrases saved during one pass exactly once', async () => {
    const w = world({ cards: [makeCard('a')] })

    const all = [w.wakeUp()]
    await settle()
    for (let i = 0; i < 10; i++) {
      w.savePhrase(`n${i}`)
      all.push(w.wakeUp())
    }

    await w.letTheNetworkAnswer()
    await Promise.all(all)

    const sent = [...w.billed()].sort()
    expect(new Set(sent).size, `${sent.length} requests were paid for ${new Set(sent).size} phrases`).toBe(
      sent.length,
    )
    expect(sent).toHaveLength(11)
    expect(
      w.cards().filter((c) => c.translation_status === 'pending'),
      'a phrase saved during the pass was left untranslated',
    ).toEqual([])
  })
})

// ── the manual Retry still gets the card attempted (AC-B.4) ───────────────────

describe('the Retry button still gets the card attempted, even pressed mid-pass', () => {
  it('attempts the exhausted card when Retry is pressed while another pass is running', async () => {
    // The user's story: a card has burned all its automatic attempts and sits "Translating…" for
    // ever. They press Retry. The worker clears that card's backoff and wakes the pass — but a
    // pass is already in the air for a different card. AC-B.4 says the card must still be
    // attempted, on the trailing pass.
    const w = world({
      cards: [makeCard('a'), makeCard('stuck')],
      retryState: { stuck: { attempts: MAX_ATTEMPTS, nextAttemptAt: NOW + BASE_BACKOFF_MS } },
    })

    const alarmWake = w.wakeUp()
    await settle()
    expect(w.billed(), 'the exhausted card was retried automatically — it is parked, by design').toEqual([
      'phrase-a',
    ])

    const retry = w.pressRetry('stuck')

    await w.letTheNetworkAnswer()
    await Promise.all([alarmWake, retry])
    await w.letTheNetworkAnswer()

    expect(
      w.billed(),
      'the Retry press was swallowed by the pass that was already running: the pass in flight wrote ' +
        'the whole backoff map back at the end, restoring the very entry Retry had just cleared, so ' +
        'the card was never attempted and stays "Translating…" for ever with a button that looks broken',
    ).toContain('phrase-stuck')
    expect(w.cards().find((c) => c.id === 'stuck')!.translation_status).toBe('done')
  })

  it('answers the Retry press rather than leaving the panel waiting', async () => {
    // AC-B.4's other half: the answer may mean "accepted" rather than "finished", but it has to
    // arrive. A press that never comes back is a button that never stops spinning.
    const w = world({ cards: [makeCard('a'), makeCard('stuck')] })

    const alarmWake = w.wakeUp()
    await settle()
    let answered = false
    const retry = w.pressRetry('stuck').then(
      () => {
        answered = true
      },
      () => {
        answered = true
      },
    )

    await w.letTheNetworkAnswer()
    await Promise.all([alarmWake, retry])

    expect(answered, 'the Retry press was never answered by the worker').toBe(true)
  })
})

// ── alarm bookkeeping is unchanged (AC-B.5) ──────────────────────────────────

describe('the retry alarm is armed while work remains and cleared when it does not', () => {
  it('clears the alarm once the last pending phrase has been translated', async () => {
    const w = world({ cards: [makeCard('a')] })

    const first = w.wakeUp()
    await w.letTheNetworkAnswer()
    await first

    expect(w.alarm(), 'the alarm was left armed with nothing pending — the worker wakes for ever').toEqual(
      ['cleared'],
    )
  })

  it('keeps the alarm armed while a phrase is still pending', async () => {
    const w = world({ cards: [makeCard('a')], vendor: 'fail' })

    const first = w.wakeUp()
    await w.letTheNetworkAnswer()
    await first

    expect(
      w.alarm(),
      'the alarm was cleared while a phrase was still pending — nothing ever retries it and the card ' +
        'stays "Translating…"',
    ).toEqual(['armed'])
  })

  it('touches the alarm once per pass, not once per wake-up', async () => {
    // A wake-up that is folded into the running pass must make no decision of its own about the
    // alarm: the pass that is actually running owns that decision, and it has not finished yet.
    const w = world({ cards: [makeCard('a')], vendor: 'fail' })

    const first = w.wakeUp()
    await settle()
    const second = w.wakeUp()
    const third = w.wakeUp()
    await settle()

    expect(w.alarm(), 'a wake-up decided the alarm before the running pass had finished').toEqual([])

    await w.letTheNetworkAnswer()
    await Promise.all([first, second, third])

    expect(
      w.alarm().length,
      `three wake-ups produced ${w.alarm().length} alarm decisions — one per wake-up rather than one ` +
        'per pass',
    ).toBeLessThanOrEqual(2)
    expect(w.alarm().at(-1), 'the last word on the alarm left a pending phrase with nothing to wake it').toBe(
      'armed',
    )
  })
})
