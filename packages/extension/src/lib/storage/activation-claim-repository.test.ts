/**
 * The once-per-enable-session activation claim, which is what makes re-enabling the extension
 * bring an already-open tab back (AC-111, `srs.md` §4.20, FR43, DD-34).
 *
 * WRITTEN WITHOUT READING `activation-claim-repository.ts` OR `activate-once.ts` (DEV_RULES §13.6).
 * Everything below comes from the acceptance written before this work started, DD-34's amended
 * trigger section, the one line of fixed interface (`session:activationClaimedAt` is the claim), and
 * the conventions its `lib/storage/` siblings hold to — one serialised chain, never rejecting, bare
 * unversioned items. The module is *called*, never read.
 *
 * WHAT THIS SLOT DECIDES, in the user's terms. A person switches SayAgain off and on again from its
 * card in `chrome://extensions` with a YouTube video open in another tab. The worker starts, finds
 * nothing in this slot, and injects the content scripts into that tab — the strip and the deck tab
 * come back without a reload. Then MV3 evicts the worker and starts it again, roughly once a minute
 * (measured: five worker instances in four minutes). Every one of those revivals asks this slot the
 * same question, and every one of them must be told the work is already done — because injecting
 * again tears the live content script down and mounts a fresh one, which the user sees as the strip
 * and the deck tab blinking away and back, the transcript emptying, and YouTube's own CC button
 * flickering.
 *
 * So there are exactly two ways to be wrong here, and they are not symmetrical:
 *   • answering "already done" when it is not → the tab stays dead until a reload. That is the floor
 *     that existed before this feature: a lost improvement.
 *   • answering "not done" when it is → the interface remounts in front of the user, again and
 *     again, for as long as the tab is open. That is a new, visible defect.
 * The read is therefore FAIL-OPEN — a read that fails must resolve to "no claim", never to "already
 * done" — and the write is what guards against the second one.
 *
 * WHAT IS NOT HERE. That the browser really gives each *enable session* its own `session:` storage,
 * really preserves it across worker eviction, and really clears it on disable→enable and on a
 * browser restart. That is the browser's behaviour, measured by hand in a real Chrome during this
 * batch; asserted here it would only test this file's own fake. What IS asserted is that the claim
 * lives in `session:` and nowhere else, because that is our decision and the whole mechanism rests
 * on it.
 *
 * The storage fake below is deliberately slow, exactly as `install-id-repository.test.ts`'s is:
 * every read and every write costs a real scheduler turn, so a read-modify-write genuinely spans a
 * turn. That is what lets the concurrency group tell a serialised claim apart from "both callers
 * read nothing, both claimed, both were told they won" — which is the double-injection defect, and
 * it passes every sequential test in this file.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'

const fake = vi.hoisted(() => ({
  store: new Map<string, unknown>(),
  keys: [] as string[],
  opts: new Map<string, Record<string, unknown> | undefined>(),
  reads: 0,
  writes: 0,
  /** How many of the NEXT reads / writes fail, as `chrome.storage` does when quota or context goes. */
  failReads: 0,
  failWrites: 0,
}))

vi.mock('wxt/storage', () => {
  const turn = () => new Promise<void>((resolve) => setImmediate(resolve))

  const read = async (key: string) => {
    fake.reads += 1
    await turn()
    if (fake.failReads > 0) {
      fake.failReads -= 1
      throw new Error(`storage read failed for ${key}`)
    }
    const stored = fake.store.get(key)
    if (stored !== undefined) return stored
    const opts = fake.opts.get(key)
    return opts?.fallback ?? opts?.defaultValue ?? null
  }

  const write = async (key: string, value: unknown) => {
    fake.writes += 1
    await turn()
    if (fake.failWrites > 0) {
      fake.failWrites -= 1
      throw new Error(`storage write failed for ${key}`)
    }
    fake.store.set(key, value)
  }

  const note = (key: string, opts?: Record<string, unknown>) => {
    if (!fake.keys.includes(key)) fake.keys.push(key)
    if (opts) fake.opts.set(key, opts)
    else if (!fake.opts.has(key)) fake.opts.set(key, undefined)
  }

  return {
    storage: {
      defineItem: (key: string, opts?: Record<string, unknown>) => {
        note(key, opts)
        return {
          getValue: () => read(key),
          setValue: (v: unknown) => write(key, v),
          removeValue: () => write(key, null),
          watch: () => () => {},
        }
      },
      getItem: (key: string, opts?: Record<string, unknown>) => {
        note(key, opts)
        return read(key)
      },
      setItem: (key: string, value: unknown) => {
        note(key)
        return write(key, value)
      },
      removeItem: (key: string) => {
        note(key)
        return write(key, null)
      },
      watch: () => () => {},
    },
  }
})

type Repository = typeof import('./activation-claim-repository')

/**
 * A worker instance. Freshly evaluating the module is what MV3 does every time it revives the
 * worker, and it is the only honest way to test the cross-revival property: whatever the module
 * remembers in its own variables dies with it, and the answer has to come from storage. The store
 * is NOT cleared here — that is what makes it the same enable session.
 */
async function startWorker(): Promise<Repository> {
  vi.resetModules()
  return import('./activation-claim-repository')
}

/** A disable→enable, or a browser restart: the browser hands the next worker an empty storage. */
function newEnableSession(): void {
  fake.store.clear()
}

const CLAIM_KEY = 'session:activationClaimedAt'

/** Either shape a "…At" string can honestly take. Which one is not fixed by the interface. */
function looksLikeAMoment(value: string): boolean {
  if (/^\d{10,}$/.test(value)) return true
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) && parsed > 0
}

beforeEach(() => {
  fake.store.clear()
  fake.keys.length = 0
  fake.opts.clear()
  fake.reads = 0
  fake.writes = 0
  fake.failReads = 0
  fake.failWrites = 0
})

// ── the slot is taken exactly once per enable session ─────────────────────────

describe('the slot can be taken once, and only the caller that took it is told so', () => {
  it('tells the first caller it took the slot', async () => {
    const repo = await startWorker()

    expect(await repo.claimActivation()).toBe(true)
  })

  it('tells the second caller it did not', async () => {
    const repo = await startWorker()

    expect(await repo.claimActivation()).toBe(true)
    expect(
      await repo.claimActivation(),
      'a second caller was told it took the slot — every open tab gets a second injection',
    ).toBe(false)
  })

  it('tells exactly one of ten sequential callers that it won', async () => {
    const repo = await startWorker()
    const answers: boolean[] = []

    for (let i = 0; i < 10; i++) answers.push(await repo.claimActivation())

    expect(answers.filter(Boolean)).toHaveLength(1)
    expect(answers[0]).toBe(true)
  })

  it('tells a LATER worker of the same enable session that the slot is taken', async () => {
    // The measured case, and the one the design is built on: the worker is evicted about once a
    // minute and comes back with none of its own memory. The claim has to be read from storage, not
    // from a variable the eviction destroyed.
    const first = await startWorker()
    expect(await first.claimActivation()).toBe(true)

    const second = await startWorker()

    expect(
      await second.claimActivation(),
      'a revived worker was told the slot was free — this is the remount the user watches happen, ' +
        'once a minute, for as long as the tab is open',
    ).toBe(false)
  })

  it('tells five revived workers in a row that the slot is taken', async () => {
    const first = await startWorker()
    await first.claimActivation()

    for (let i = 0; i < 5; i++) {
      const revived = await startWorker()
      expect(await revived.claimActivation(), `revival ${i + 1} was told the slot was free`).toBe(false)
    }
  })

  it('does not move the moment a declined call finds already recorded', async () => {
    // The claim doubles as the record of WHEN this enable session was activated, and the activation
    // report is the only account of this path anybody reads. A declining call that rewrote the stamp
    // would make every revival look like a fresh activation.
    const repo = await startWorker()
    await repo.claimActivation()
    const taken = fake.store.get(CLAIM_KEY)

    await repo.claimActivation()
    await repo.claimActivation()

    expect(fake.store.get(CLAIM_KEY)).toBe(taken)
  })

  it('is free again in a new enable session — which is the whole point of the mechanism', async () => {
    // Off and on from the card, or a browser restart: the browser clears this storage, so the next
    // worker must be told the slot is free and go and activate the open tabs.
    const before = await startWorker()
    expect(await before.claimActivation()).toBe(true)

    newEnableSession()
    const after = await startWorker()

    expect(
      await after.claimActivation(),
      'a brand-new enable session was told the work was already done — the tab the user left open ' +
        'stays dead until they reload it, which is the defect AC-111 and `srs.md` §4.20 exist ' +
          'to remove',
    ).toBe(true)
  })
})

// ── two callers in the same instant ──────────────────────────────────────────
//
// Not hypothetical: the two entry points race by construction. `onInstalled` arrives 1–2 ms after
// module evaluation, so the install path and the first-worker-start path ask this slot at
// effectively the same moment. If both are told they won, both inject.

describe('two callers in the same instant — exactly one of them wins', () => {
  it('tells one of two concurrent callers it won, and the other that it lost', async () => {
    const repo = await startWorker()

    const answers = await Promise.all([repo.claimActivation(), repo.claimActivation()])

    expect(
      answers.filter(Boolean),
      `both concurrent callers were told they won — a check-then-write that is not serialised: ` +
        `${JSON.stringify(answers)}`,
    ).toHaveLength(1)
  })

  it('tells exactly one of five concurrent callers it won, and stores exactly one moment', async () => {
    const repo = await startWorker()

    const answers = await Promise.all(Array.from({ length: 5 }, () => repo.claimActivation()))

    expect(answers.filter(Boolean)).toHaveLength(1)
    expect(typeof fake.store.get(CLAIM_KEY)).toBe('string')
  })

  it('tells exactly one of twenty concurrent callers it won', async () => {
    const repo = await startWorker()

    const answers = await Promise.all(Array.from({ length: 20 }, () => repo.claimActivation()))

    expect(answers.filter(Boolean)).toHaveLength(1)
  })

  it('answers the winner’s moment to everybody who asks afterwards', async () => {
    const repo = await startWorker()
    await Promise.all([repo.claimActivation(), repo.claimActivation(), repo.claimActivation()])

    expect(await repo.getActivationClaim()).toBe(fake.store.get(CLAIM_KEY))
  })

  it('serialises a burst behind a read of the claim', async () => {
    // Mixed traffic on the one chain: the report reads the claim while the entry points are still
    // deciding. Nobody may be told twice that they won because a read interleaved.
    const repo = await startWorker()

    const results = await Promise.all([
      repo.claimActivation(),
      repo.getActivationClaim(),
      repo.claimActivation(),
      repo.getActivationClaim(),
    ])

    expect([results[0], results[2]].filter(Boolean)).toHaveLength(1)
  })
})

// ── where the claim lives, and why it must be there ──────────────────────────

describe('the claim lives in the browser’s session storage and nowhere else', () => {
  it('is `session:activationClaimedAt`', async () => {
    const repo = await startWorker()
    await repo.claimActivation()

    expect(fake.keys, `keys touched: ${fake.keys.join(', ')}`).toContain(CLAIM_KEY)
  })

  it('touches nothing outside `session:` — a `local:` claim would switch the feature off for ever', async () => {
    // THE ONE THAT MATTERS MOST IN THIS GROUP. `local:` storage survives a disable→enable and a
    // browser restart. A claim kept there would be written once, on the day of the install, and
    // found by every worker after it — so switching SayAgain off and on again would never activate
    // an open tab again, for the life of the profile, and nothing anywhere would say why. The whole
    // mechanism is the choice of storage area.
    const repo = await startWorker()
    await repo.claimActivation()
    await repo.getActivationClaim()

    for (const key of fake.keys) {
      expect(
        key.startsWith('session:'),
        `${key} is not session storage — a claim that outlives the enable session never lets an ` +
          `already-open tab be activated again`,
      ).toBe(true)
    }
  })

  it('touches no synced item — this is a fact about one browser session on one machine', async () => {
    const repo = await startWorker()
    await repo.claimActivation()

    for (const key of fake.keys) expect(key.startsWith('sync:'), `${key} is a synced item`).toBe(false)
  })

  it('never touches `local:settings` or the on/off flag', async () => {
    // The claim is not a setting and not a state the user owns. It also must not read the on/off
    // flag: a tab is activated whether SayAgain is switched on or off, because the injection is what
    // creates the listener the switch needs (DD-31, DD-34).
    const repo = await startWorker()
    await repo.claimActivation()
    await repo.getActivationClaim()

    expect(fake.keys).not.toContain('local:settings')
    expect(fake.keys).not.toContain('sync:settings')
    expect(fake.keys).not.toContain('local:extensionEnabled')
  })

  it('stores a bare unversioned value, like every other scalar item in this folder', async () => {
    // A versioned WXT item writes a companion `$` record beside the value. A moment has no shape
    // that can change, so a version would be metadata about nothing — the same reasoning as
    // `local:installId` and `local:extensionEnabled`.
    const repo = await startWorker()
    await repo.claimActivation()

    for (const key of fake.keys) {
      expect(fake.opts.get(key)?.version, `${key} is versioned`).toBeUndefined()
      expect(fake.opts.get(key)?.migrations, `${key} has migrations`).toBeUndefined()
    }
  })
})

// ── what it stores, and what it answers ──────────────────────────────────────

describe('the claim records when this enable session was activated', () => {
  it('answers nothing at all before anybody has claimed', async () => {
    const repo = await startWorker()

    expect(await repo.getActivationClaim()).toBeNull()
  })

  it('answers what was stored once the slot has been taken', async () => {
    const repo = await startWorker()
    await repo.claimActivation()

    const claim = await repo.getActivationClaim()

    expect(claim).not.toBeNull()
    expect(typeof claim).toBe('string')
    expect(claim).not.toBe('')
  })

  it('records a moment, not a bare flag — the activation report has to be able to say when', async () => {
    const before = Date.now()
    const repo = await startWorker()
    await repo.claimActivation()
    const after = Date.now()

    const claim = (await repo.getActivationClaim()) as string
    expect(looksLikeAMoment(claim), `${claim} does not read as a moment in time`).toBe(true)

    const at = /^\d{10,}$/.test(claim) ? Number(claim) : Date.parse(claim)
    expect(at).toBeGreaterThanOrEqual(before - 1_000)
    expect(at).toBeLessThanOrEqual(after + 1_000)
  })

  it('answers a claim a previous worker of this session left behind', async () => {
    const first = await startWorker()
    await first.claimActivation()
    const stored = fake.store.get(CLAIM_KEY)

    const revived = await startWorker()

    expect(await revived.getActivationClaim()).toBe(stored)
  })

  it('answers nothing again in a new enable session', async () => {
    const before = await startWorker()
    await before.claimActivation()

    newEnableSession()
    const after = await startWorker()

    expect(await after.getActivationClaim()).toBeNull()
  })
})

// ── storage failing must never mean "already done" ───────────────────────────

describe('a storage failure never rejects and never reads as “already done”', () => {
  it('treats a read that fails as no claim, and takes the slot', async () => {
    // FAIL-OPEN, and the asymmetry is the argument. If a failed read answered "already done", every
    // open tab in that session stays dead until the user reloads it, and the only visible symptom is
    // absence — indistinguishable from the defect this whole item exists to remove. Taking the slot
    // instead costs, at worst, one extra activation.
    const repo = await startWorker()
    fake.failReads = 1

    expect(
      await repo.claimActivation(),
      'a failed read was taken for a claim — the tab the user left open stays dead and nothing says why',
    ).toBe(true)
  })

  it('answers nothing when the read of the claim fails, rather than rejecting', async () => {
    const repo = await startWorker()
    await repo.claimActivation()
    fake.failReads = 1

    await expect(repo.getActivationClaim()).resolves.toBeNull()
  })

  it('never rejects when the write fails', async () => {
    // Which way it answers here is NOT pinned, deliberately: the acceptance fixes the read direction
    // and not this one, and both answers are defensible (see the report for this item). What is
    // fixed is that a lifecycle listener with no `catch` above it is never handed a rejection.
    const repo = await startWorker()
    fake.failWrites = 1

    await expect(repo.claimActivation()).resolves.toEqual(expect.any(Boolean))
  })

  it('never rejects when both the read and the write fail', async () => {
    const repo = await startWorker()
    fake.failReads = 1
    fake.failWrites = 1

    await expect(repo.claimActivation()).resolves.toEqual(expect.any(Boolean))
  })

  it('never rejects when every call fails, for either function', async () => {
    const repo = await startWorker()
    fake.failReads = 20
    fake.failWrites = 20

    await expect(repo.claimActivation()).resolves.toEqual(expect.any(Boolean))
    await expect(repo.getActivationClaim()).resolves.toBeNull()
    await expect(repo.claimActivation()).resolves.toEqual(expect.any(Boolean))
  })

  it('keeps working after a failure has passed — one bad read does not wedge the chain', async () => {
    // The serialised chain every repository here uses is a shared queue: a rejection that is not
    // absorbed poisons every later call, and the symptom would be the whole feature going quiet
    // from the first hiccup onwards.
    const repo = await startWorker()
    fake.failReads = 1
    await repo.claimActivation()

    const claim = await repo.getActivationClaim()

    expect(claim === null || typeof claim === 'string').toBe(true)
    await expect(repo.claimActivation()).resolves.toEqual(expect.any(Boolean))
  })

  it('a failed FIRST claim does not stop a later worker from taking the slot', async () => {
    // The whole point of fail-open, one level up: nothing about a storage hiccup may end with the
    // slot permanently in a state where no worker will ever activate the open tabs again.
    const first = await startWorker()
    fake.failReads = 1
    fake.failWrites = 1
    await first.claimActivation()

    // The hiccup is over, and the browser has handed the next worker a clean session.
    fake.failReads = 0
    fake.failWrites = 0
    newEnableSession()
    const second = await startWorker()

    expect(await second.claimActivation()).toBe(true)
  })
})
