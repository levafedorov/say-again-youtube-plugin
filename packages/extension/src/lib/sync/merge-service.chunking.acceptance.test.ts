// Acceptance tests for DW-147 / batch `throttle-bulk-billing` item 2 — the byte-sized
// chunker and the upload-pending flag, criteria B2, B3 (the merge half) and B7.
//
// Written from the acceptance criteria and the "Public interface" block in
// `_bmad-output/implementation-artifacts/batch-journal.md`, and from DD-41 for the why.
// The implementation on `fix/bulk-upload-capacity` was deliberately NOT read
// (DEV_RULES §13.6) — these assertions come from the specification only.
//
// The single most important test in this file is not any one number. It is
// "no chunk the packer emits ever serialises above the budget", asserted for
// pathological card shapes as well as realistic ones: `CardSchema` puts no length
// limit on `phrase_text`, `video_title` or `video_url`, so a packer that is correct
// for a 679-byte card and wrong for a 40 KB one is exactly the defect DD-41 rejected
// as "a derivation whose input is unbounded is not a derivation".
import { describe, it, expect, vi } from 'vitest'
import { runMerge, chunkCardsByBytes } from './merge-service'
import type { MergeDeps } from './merge-service'
import type { AuthSession, Card } from '@say-again/shared'
import { MAX_BULK_CARDS, BULK_CHUNK_BUDGET_BYTES, MAX_BULK_BODY_BYTES } from '@say-again/shared'
import type { Settings } from '../storage/settings'

// The new deps the public-interface block adds to MergeDeps. Written as an
// intersection rather than edited into MergeDeps so this file compiles both before
// and after the implementation lands, and so it never quietly stops asserting them.
type Deps = MergeDeps & {
  setUploadPending(userId: string): Promise<void>
  clearUploadPending(userId: string): Promise<void>
}

const SESSION: AuthSession = {
  accessToken: 'access-tok',
  refreshToken: 'refresh-tok',
  expiresAt: 9999999999,
  user: { id: 'user-123', email: 'u@example.com' },
}

const SETTINGS: Settings = { hover_to_pause: true, native_language: 'ru' }

const encoder = new TextEncoder()
/** What the wire actually carries: UTF-8 BYTES of the serialised value, not characters. */
function jsonBytes(value: unknown): number {
  return encoder.encode(JSON.stringify(value)).length
}

// ──── card fixtures ───────────────────────────────────────────────────────────

/**
 * A card whose serialised size is EXACTLY `bytes` and whose `created_at` is derived
 * from `i` so ordering is checkable. `i` is zero-padded to a fixed width so every
 * card in a run has the same overhead and `bytes` really is the size.
 */
function cardOfSize(i: number, bytes: number, filler = 'x'): Card {
  const base: Card = {
    id: `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, '0')}`,
    platform: 'youtube',
    video_id: 'dQw4w9WgXcQ',
    video_title: 'A video title of a perfectly ordinary length',
    video_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    phrase_text: '',
    timestamp_seconds: 1000 + i,
    created_at: isoAt(i),
    translation: null,
    translation_status: 'pending',
    translation_lang: null,
  }
  const fillerBytes = encoder.encode(filler).length
  const overhead = jsonBytes(base)
  const room = Math.max(0, bytes - overhead)
  return { ...base, phrase_text: filler.repeat(Math.floor(room / fillerBytes)) }
}

/** Distinct, sortable, FIXED-WIDTH timestamps — card 0 is the oldest. */
function isoAt(i: number): string {
  const ms = Date.UTC(2026, 0, 1) + i * 60_000
  return new Date(ms).toISOString()
}

/** DD-41's measured figure for a real card. Used where "realistic" is load-bearing. */
const REALISTIC_CARD_BYTES = 679

function realisticCard(i: number): Card {
  return cardOfSize(i, REALISTIC_CARD_BYTES)
}

/** Newest first, which is the order `runMerge` hands the packer. */
function newestFirst(cards: Card[]): Card[] {
  return [...cards].sort((a, b) => b.created_at.localeCompare(a.created_at))
}

/** Deterministic PRNG so a failing random case is reproducible from its seed. */
function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 0x100000000
  }
}

function makeDeps(overrides: Partial<Deps> = {}): Deps {
  return {
    getSession: vi.fn(async () => SESSION),
    hasMerged: vi.fn(async () => false),
    markMerged: vi.fn(async () => {}),
    getLocalCards: vi.fn(async () => [realisticCard(1), realisticCard(2)]),
    getLocalSettings: vi.fn(async () => SETTINGS),
    bulkUploadCards: vi.fn(async () => ({ ok: true }) as const),
    mergeProfileSettings: vi.fn(async () => ({ ok: true }) as const),
    setUploadPending: vi.fn(async () => {}),
    // Added when the review sent B4 home: the footer must say "failed", not "in
    // progress", so the refusal is its own recorded fact. Fixture-only line — no
    // assertion in this file was changed.
    markUploadFailed: vi.fn(async () => {}),
    clearUploadPending: vi.fn(async () => {}),
    ...overrides,
  }
}

/** Every card the merge actually put on the wire, in the order it went. */
function uploadedChunks(deps: Deps): Card[][] {
  return (deps.bulkUploadCards as unknown as { mock: { calls: [string, Card[]][] } }).mock.calls.map(
    (call) => call[1],
  )
}

// ──────────────────────────────────────────────────────────────────────────────
// B2 — the property that holds for ANY card content
// ──────────────────────────────────────────────────────────────────────────────

describe('chunkCardsByBytes — no chunk ever serialises above the budget (B2)', () => {
  it('holds for a hundred ordinary cards', () => {
    const budget = 8 * 1024
    const cards = newestFirst(Array.from({ length: 100 }, (_, i) => realisticCard(i)))
    const { chunks, oversized } = chunkCardsByBytes(cards, budget)
    expect(oversized).toEqual([])
    for (const chunk of chunks) expect(jsonBytes(chunk)).toBeLessThanOrEqual(budget)
  })

  it('holds when one caption line is forty kilobytes and the rest are ordinary', () => {
    // The case a count-based cap cannot see. Nothing in `CardSchema` stops a user
    // from holding a card like this, and one of them is enough to push a "safe"
    // number of cards over any byte cap.
    const budget = 64 * 1024
    const cards = newestFirst([
      ...Array.from({ length: 40 }, (_, i) => realisticCard(i)),
      cardOfSize(500, 40 * 1024),
      ...Array.from({ length: 40 }, (_, i) => realisticCard(100 + i)),
    ])
    const { chunks, oversized } = chunkCardsByBytes(cards, budget)
    expect(oversized).toEqual([])
    for (const chunk of chunks) expect(jsonBytes(chunk)).toBeLessThanOrEqual(budget)
  })

  it('counts BYTES, not characters: multibyte phrases do not overflow the budget', () => {
    // A packer that measures `JSON.stringify(chunk).length` passes every ASCII test
    // in this file and still ships a body three times the budget the moment a
    // learner saves Chinese, Japanese, Korean, Russian or emoji — which is the
    // entire audience of a language-learning product. Each of these characters is
    // three UTF-8 bytes.
    const budget = 16 * 1024
    const cards = newestFirst(Array.from({ length: 30 }, (_, i) => cardOfSize(i, 4 * 1024, '好')))
    const { chunks, oversized } = chunkCardsByBytes(cards, budget)
    expect(oversized).toEqual([])
    for (const chunk of chunks) expect(jsonBytes(chunk)).toBeLessThanOrEqual(budget)
  })

  it('holds across two hundred randomly sized collections', () => {
    const random = rng(20260814)
    for (let round = 0; round < 200; round++) {
      const budget = 2 * 1024 + Math.floor(random() * 60 * 1024)
      const count = 1 + Math.floor(random() * 40)
      const cards = newestFirst(
        Array.from({ length: count }, (_, i) => cardOfSize(i, 200 + Math.floor(random() * 20 * 1024))),
      )
      const { chunks } = chunkCardsByBytes(cards, budget)
      for (const chunk of chunks) {
        expect(
          jsonBytes(chunk),
          `round ${round}: budget ${budget}, ${count} cards, chunk of ${chunk.length}`,
        ).toBeLessThanOrEqual(budget)
      }
    }
  })

  it('a chunk packed to the real budget still fits inside what the endpoint accepts', () => {
    // The cross-package half of B2: the client's budget and the server's cap are two
    // numbers that only mean something together. A chunk packed as full as the packer
    // will pack it must still be a body POST /cards/bulk accepts.
    const cards = newestFirst(Array.from({ length: MAX_BULK_CARDS }, (_, i) => cardOfSize(i, 4 * 1024)))
    const { chunks } = chunkCardsByBytes(cards, BULK_CHUNK_BUDGET_BYTES)
    expect(chunks.length).toBeGreaterThan(0)
    for (const chunk of chunks) expect(jsonBytes(chunk)).toBeLessThan(MAX_BULK_BODY_BYTES)
  })

  it('a full free tier of realistic cards is still ONE request', () => {
    // The promise attached to the chosen numbers (journal, questions section): a
    // normal first sign-in does not become a hundred round trips.
    const cards = newestFirst(Array.from({ length: MAX_BULK_CARDS }, (_, i) => realisticCard(i)))
    const { chunks, oversized } = chunkCardsByBytes(cards, BULK_CHUNK_BUDGET_BYTES)
    expect(oversized).toEqual([])
    expect(chunks).toHaveLength(1)
    expect(chunks[0]).toHaveLength(MAX_BULK_CARDS)
  })
})

// ──────────────────────────────────────────────────────────────────────────────
// B7 — newest-first, because the server keeps the longest prefix that fits
// ──────────────────────────────────────────────────────────────────────────────

describe('chunkCardsByBytes — newest-first order survives chunking (B7)', () => {
  it('the flattened chunks are the input in the same order, newest first', () => {
    const budget = 8 * 1024
    const cards = newestFirst(Array.from({ length: 60 }, (_, i) => realisticCard(i)))
    const { chunks } = chunkCardsByBytes(cards, budget)
    const flattened = chunks.flat()
    expect(flattened.map((c) => c.id)).toEqual(cards.map((c) => c.id))
  })

  it('every card in an earlier chunk is newer than every card in a later chunk', () => {
    // Stated as the property rather than as "same order", because THIS is what the
    // server's keep-newest-on-overflow backstop depends on: chunk 1 takes the free
    // slots first, so chunk 1 must hold the newest cards.
    const budget = 8 * 1024
    const cards = newestFirst(Array.from({ length: 60 }, (_, i) => realisticCard(i)))
    const { chunks } = chunkCardsByBytes(cards, budget)
    expect(chunks.length).toBeGreaterThan(1)
    for (let i = 0; i + 1 < chunks.length; i++) {
      const oldestInThisChunk = chunks[i]!.at(-1)!.created_at
      const newestInNextChunk = chunks[i + 1]![0]!.created_at
      expect(oldestInThisChunk > newestInNextChunk).toBe(true)
    }
  })

  it('within a chunk the cards are newest first too', () => {
    const budget = 8 * 1024
    const cards = newestFirst(Array.from({ length: 60 }, (_, i) => realisticCard(i)))
    const { chunks } = chunkCardsByBytes(cards, budget)
    for (const chunk of chunks) {
      const stamps = chunk.map((c) => c.created_at)
      expect(stamps).toEqual([...stamps].sort((a, b) => b.localeCompare(a)))
    }
  })
})

// ──────────────────────────────────────────────────────────────────────────────
// The oversized-card dead end
// ──────────────────────────────────────────────────────────────────────────────

describe('chunkCardsByBytes — a card too big to send is returned, never emitted, never dropped', () => {
  it('a card larger than the budget on its own comes back in `oversized`', () => {
    const budget = 16 * 1024
    const monster = cardOfSize(999, 40 * 1024)
    const cards = newestFirst([...Array.from({ length: 10 }, (_, i) => realisticCard(i)), monster])
    const { chunks, oversized } = chunkCardsByBytes(cards, budget)
    expect(oversized.map((c) => c.id)).toEqual([monster.id])
    // And it is never put in a chunk — a request of one card that is certain to be
    // refused is worse than not sending it: it fails the whole merge for nothing.
    expect(chunks.flat().map((c) => c.id)).not.toContain(monster.id)
  })

  it('nothing is silently lost: every input card is in exactly one of the two outputs', () => {
    const budget = 16 * 1024
    const cards = newestFirst([
      ...Array.from({ length: 10 }, (_, i) => realisticCard(i)),
      cardOfSize(900, 30 * 1024),
      cardOfSize(901, 90 * 1024),
    ])
    const { chunks, oversized } = chunkCardsByBytes(cards, budget)
    const seen = [...chunks.flat(), ...oversized].map((c) => c.id)
    expect(seen.slice().sort()).toEqual(cards.map((c) => c.id).sort())
    expect(new Set(seen).size).toBe(cards.length)
  })

  it('the sendable cards are still chunked normally alongside an oversized one', () => {
    const budget = 16 * 1024
    const ordinary = Array.from({ length: 10 }, (_, i) => realisticCard(i))
    const cards = newestFirst([...ordinary, cardOfSize(999, 40 * 1024)])
    const { chunks } = chunkCardsByBytes(cards, budget)
    expect(chunks.flat()).toHaveLength(ordinary.length)
    for (const chunk of chunks) expect(jsonBytes(chunk)).toBeLessThanOrEqual(budget)
  })

  it('a card sitting exactly on the budget is sendable, not oversized', () => {
    // Off-by-one at the boundary decides whether a legitimate card can ever sync.
    const budget = 4 * 1024
    // `[card]` costs the card plus the two array brackets.
    const exact = cardOfSize(1, budget - 2)
    expect(jsonBytes([exact])).toBe(budget)
    const { chunks, oversized } = chunkCardsByBytes([exact], budget)
    expect(oversized).toEqual([])
    expect(chunks).toEqual([[exact]])
  })
})

describe('chunkCardsByBytes — degenerate inputs', () => {
  it('no cards means nothing to send and nothing oversized', () => {
    const { chunks, oversized } = chunkCardsByBytes([], 16 * 1024)
    expect(chunks.flat()).toEqual([])
    expect(oversized).toEqual([])
  })

  it('never emits an empty chunk', () => {
    const budget = 4 * 1024
    const cards = newestFirst([
      cardOfSize(1, 3 * 1024),
      cardOfSize(2, 30 * 1024),
      cardOfSize(3, 3 * 1024),
      cardOfSize(4, 30 * 1024),
    ])
    const { chunks } = chunkCardsByBytes(cards, budget)
    for (const chunk of chunks) expect(chunk.length).toBeGreaterThan(0)
  })
})

// ──────────────────────────────────────────────────────────────────────────────
// runMerge — chunked, sequential, newest-first (B7), and the pending flag (B3)
// ──────────────────────────────────────────────────────────────────────────────

/** Enough cards, big enough, to force the merge into several requests. */
function multiChunkCards(): Card[] {
  return Array.from({ length: 60 }, (_, i) => cardOfSize(i, 8 * 1024))
}

describe('runMerge — the upload is chunked and sent one request at a time (B7)', () => {
  it('sends several requests when the collection does not fit in one', async () => {
    const deps = makeDeps({ getLocalCards: vi.fn(async () => multiChunkCards()) })
    const result = await runMerge(deps, { reuploadIfMerged: true })
    expect(result).toEqual({ status: 'merged' })
    expect(uploadedChunks(deps).length).toBeGreaterThan(1)
  })

  it('the newest cards go in the FIRST request, even when local storage is unsorted', async () => {
    // B7 end to end, and it does not care where the sort lives. The server keeps the
    // longest prefix that fits the account's remaining free slots, so if the oldest
    // cards travel first, an overflowing account keeps the WRONG cards — the user's
    // most recent captures are the ones that vanish.
    const cards = multiChunkCards()
    const shuffled = [cards[10]!, cards[59]!, cards[0]!, ...cards.filter((_, i) => ![0, 10, 59].includes(i))]
    const deps = makeDeps({ getLocalCards: vi.fn(async () => shuffled) })
    await runMerge(deps, { reuploadIfMerged: true })

    const sent = uploadedChunks(deps).flat()
    const stamps = sent.map((c) => c.created_at)
    expect(stamps).toEqual([...stamps].sort((a, b) => b.localeCompare(a)))
    expect(uploadedChunks(deps)[0]![0]!.id).toBe(cards[59]!.id) // the newest card
  })

  it('requests do not overlap — one chunk is in flight at a time', async () => {
    // Concurrency would not corrupt anything (the SQL function locks per user), but
    // WHICH cards survive an overflow would stop being "the newest" and become
    // "whichever request won the lock". That is B7 failing quietly.
    let inFlight = 0
    let maxInFlight = 0
    const deps = makeDeps({
      getLocalCards: vi.fn(async () => multiChunkCards()),
      bulkUploadCards: vi.fn(async () => {
        inFlight++
        maxInFlight = Math.max(maxInFlight, inFlight)
        await new Promise((r) => setTimeout(r, 1))
        inFlight--
        return { ok: true } as const
      }),
    })
    await runMerge(deps, { reuploadIfMerged: true })
    expect(uploadedChunks(deps).length).toBeGreaterThan(1)
    expect(maxInFlight).toBe(1)
  })

  it('no single request exceeds the card count the schema accepts', async () => {
    // `BulkCardsRequestSchema` rejects an array longer than MAX_BULK_CARDS as
    // validation_failed. A byte-based packer that ignores the count would build a
    // request the server refuses for the OTHER reason.
    const deps = makeDeps({
      getLocalCards: vi.fn(async () => Array.from({ length: 100 }, (_, i) => realisticCard(i))),
    })
    await runMerge(deps, { reuploadIfMerged: true })
    for (const chunk of uploadedChunks(deps)) {
      expect(chunk.length).toBeLessThanOrEqual(MAX_BULK_CARDS)
    }
  })

  it('still ships at most MAX_BULK_CARDS cards in total, and they are the newest', async () => {
    const many = Array.from({ length: 150 }, (_, i) => realisticCard(i))
    const deps = makeDeps({ getLocalCards: vi.fn(async () => many) })
    await runMerge(deps, { reuploadIfMerged: true })

    const sent = uploadedChunks(deps).flat()
    expect(sent).toHaveLength(MAX_BULK_CARDS)
    expect(sent.map((c) => c.id)).toEqual(newestFirst(many).slice(0, MAX_BULK_CARDS).map((c) => c.id))
  })
})

describe('runMerge — the upload-pending flag (B3)', () => {
  it('marks the account upload-pending BEFORE the first request goes out', async () => {
    const order: string[] = []
    const deps = makeDeps({
      getLocalCards: vi.fn(async () => multiChunkCards()),
      setUploadPending: vi.fn(async () => {
        order.push('set')
      }),
      clearUploadPending: vi.fn(async () => {
        order.push('clear')
      }),
      bulkUploadCards: vi.fn(async () => {
        order.push('upload')
        return { ok: true } as const
      }),
    })
    await runMerge(deps, { reuploadIfMerged: true })
    expect(deps.setUploadPending).toHaveBeenCalledWith('user-123')
    expect(order[0]).toBe('set')
    // …and cleared only after the LAST chunk landed.
    expect(order.at(-1)).toBe('clear')
    expect(order.filter((o) => o === 'set')).toHaveLength(1)
  })

  it('clears the flag once every chunk has succeeded', async () => {
    const deps = makeDeps({ getLocalCards: vi.fn(async () => multiChunkCards()) })
    const result = await runMerge(deps, { reuploadIfMerged: true })
    expect(result).toEqual({ status: 'merged' })
    expect(deps.clearUploadPending).toHaveBeenCalledWith('user-123')
  })

  it('LEAVES the flag set when a chunk fails, so hydration cannot delete the cards', async () => {
    // This is the data loss in DW-147, at its source. If the flag is cleared (or
    // never set) on a failed upload, the sign-in path goes straight on to hydrate,
    // the cloud is treated as authoritative, and the cards on this device are gone.
    let call = 0
    const deps = makeDeps({
      getLocalCards: vi.fn(async () => multiChunkCards()),
      bulkUploadCards: vi.fn(async () => {
        call++
        return call === 1 ? ({ ok: true } as const) : ({ ok: false, code: 'service_unavailable' } as const)
      }),
    })
    const result = await runMerge(deps, { reuploadIfMerged: true })
    expect(result).toEqual({ status: 'failed' })
    expect(deps.setUploadPending).toHaveBeenCalledWith('user-123')
    expect(deps.clearUploadPending).not.toHaveBeenCalled()
    expect(deps.markMerged).not.toHaveBeenCalled()
  })

  it('leaves the flag set when the very first chunk fails', async () => {
    const deps = makeDeps({
      getLocalCards: vi.fn(async () => multiChunkCards()),
      bulkUploadCards: vi.fn(async () => ({ ok: false, code: 'service_unavailable' }) as const),
    })
    expect(await runMerge(deps, { reuploadIfMerged: true })).toEqual({ status: 'failed' })
    expect(deps.clearUploadPending).not.toHaveBeenCalled()
    expect(deps.markMerged).not.toHaveBeenCalled()
  })

  it('an oversized card fails the merge, leaves the flag set, and is never put on the wire', async () => {
    // The dead end DD-41 names: a card whose own JSON exceeds the budget can never be
    // uploaded. The honest outcome is a failed merge with the flag set — nothing is
    // deleted, and the account simply stops syncing down until the card is removed.
    const monster = cardOfSize(999, BULK_CHUNK_BUDGET_BYTES + 10 * 1024)
    const deps = makeDeps({
      getLocalCards: vi.fn(async () => [...Array.from({ length: 5 }, (_, i) => realisticCard(i)), monster]),
    })
    const result = await runMerge(deps, { reuploadIfMerged: true })
    expect(result).toEqual({ status: 'failed' })
    expect(deps.clearUploadPending).not.toHaveBeenCalled()
    expect(deps.markMerged).not.toHaveBeenCalled()
    expect(uploadedChunks(deps).flat().map((c) => c.id)).not.toContain(monster.id)
  })

  it('the `inactive` path never touches the flag', async () => {
    // "`inactive` / `already-merged` return before the upload block and are unchanged
    // in every respect, including never touching the flag" — public interface, item 2.
    const deps = makeDeps({ getSession: vi.fn(async () => null) })
    expect(await runMerge(deps)).toEqual({ status: 'inactive' })
    expect(deps.setUploadPending).not.toHaveBeenCalled()
    expect(deps.clearUploadPending).not.toHaveBeenCalled()
    expect(deps.bulkUploadCards).not.toHaveBeenCalled()
  })

  it('the `already-merged` path never touches the flag', async () => {
    // Clearing it here would be the subtle version of the same bug: a worker wake-up
    // would wipe the "we still owe the cloud these cards" fact set by a failed
    // sign-in upload, and the next hydrate would delete them.
    const deps = makeDeps({ hasMerged: vi.fn(async () => true) })
    expect(await runMerge(deps)).toEqual({ status: 'already-merged' })
    expect(deps.setUploadPending).not.toHaveBeenCalled()
    expect(deps.clearUploadPending).not.toHaveBeenCalled()
    expect(deps.bulkUploadCards).not.toHaveBeenCalled()
  })

  it('a failed SETTINGS merge does not re-arm the flag — the cards did reach the cloud', async () => {
    // Reading taken from the public interface, which says the flag is cleared "after
    // the last chunk succeeds": the settings merge runs after that, and its failure
    // says nothing about whether the cards are in the cloud. Hydration is safe, so
    // blocking it would stop this account's other devices syncing for no reason.
    // Recorded as an interpretation, not as something the acceptance spells out.
    const deps = makeDeps({
      mergeProfileSettings: vi.fn(async () => ({ ok: false, code: 'service_unavailable' }) as const),
    })
    expect(await runMerge(deps)).toEqual({ status: 'failed' })
    expect(deps.clearUploadPending).toHaveBeenCalledWith('user-123')
    expect(deps.markMerged).not.toHaveBeenCalled()
  })
})

// ─────────────────────────────────────────────────────────────────────────────
// Added after review, with the rest of B4's fix. The flag above is a data-safety
// fact and is up for the whole of a HEALTHY upload; the one below is the fact the
// user is shown, and it is only ever raised by an upload that was actually refused.
// ─────────────────────────────────────────────────────────────────────────────
describe('runMerge — the upload-FAILED flag, which is what the user is shown (B4)', () => {
  it('a healthy upload never raises it, so an ordinary sign-in says nothing alarming', async () => {
    // The bug this half prevents, in the user's terms: sign in with a hundred cards on
    // a slow connection, and for the several seconds the upload takes the sidebar —
    // which is open, because signing in is what makes it re-pull — says "Server
    // problem" at somebody whose sign-in is working perfectly.
    const deps = makeDeps({ getLocalCards: vi.fn(async () => multiChunkCards()) })
    const result = await runMerge(deps, { reuploadIfMerged: true })
    expect(result).toEqual({ status: 'merged' })
    expect(deps.markUploadFailed).not.toHaveBeenCalled()
  })

  it('a refused chunk raises it, and only after the refusal has actually happened', async () => {
    const order: string[] = []
    const deps = makeDeps({
      getLocalCards: vi.fn(async () => multiChunkCards()),
      setUploadPending: vi.fn(async () => {
        order.push('set-pending')
      }),
      markUploadFailed: vi.fn(async () => {
        order.push('mark-failed')
      }),
      bulkUploadCards: vi.fn(async () => {
        order.push('upload')
        return { ok: false, code: 'service_unavailable' } as const
      }),
    })
    expect(await runMerge(deps, { reuploadIfMerged: true })).toEqual({ status: 'failed' })
    expect(deps.markUploadFailed).toHaveBeenCalledWith('user-123')
    // The pending flag still goes up FIRST — a worker evicted mid-upload has to leave
    // hydration blocked, and that property is untouched by this addition.
    expect(order[0]).toBe('set-pending')
    expect(order.indexOf('mark-failed')).toBeGreaterThan(order.indexOf('upload'))
  })

  it('an oversized card raises it too — that upload did not put every card in the cloud', async () => {
    const monster = cardOfSize(999, BULK_CHUNK_BUDGET_BYTES + 10 * 1024)
    const deps = makeDeps({
      getLocalCards: vi.fn(async () => [realisticCard(1), monster]),
    })
    expect(await runMerge(deps, { reuploadIfMerged: true })).toEqual({ status: 'failed' })
    expect(deps.markUploadFailed).toHaveBeenCalledWith('user-123')
  })

  it('a failed SETTINGS merge does not raise it — the cards DID reach the cloud', async () => {
    // Same settled reading as the flag above: the settings merge runs after the last
    // chunk landed, so its failure says nothing about whether the cards are in the
    // cloud. Warning the user their cards are not synced would simply be false.
    const deps = makeDeps({
      mergeProfileSettings: vi.fn(async () => ({ ok: false, code: 'service_unavailable' }) as const),
    })
    expect(await runMerge(deps)).toEqual({ status: 'failed' })
    expect(deps.markUploadFailed).not.toHaveBeenCalled()
  })

  it('the `inactive` and `already-merged` paths never touch it either', async () => {
    const inactive = makeDeps({ getSession: vi.fn(async () => null) })
    expect(await runMerge(inactive)).toEqual({ status: 'inactive' })
    expect(inactive.markUploadFailed).not.toHaveBeenCalled()

    const merged = makeDeps({ hasMerged: vi.fn(async () => true) })
    expect(await runMerge(merged)).toEqual({ status: 'already-merged' })
    expect(merged.markUploadFailed).not.toHaveBeenCalled()
  })
})
