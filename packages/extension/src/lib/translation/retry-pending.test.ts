import { describe, it, expect, vi, beforeEach } from 'vitest'
import { runRetryPass, backoff, BASE_BACKOFF_MS, MAX_BACKOFF_MS, MAX_ATTEMPTS } from './retry-pending'
import type { RetryPassDeps } from './retry-pending'
import type { StoredCard } from '../storage/card'
import type { TranslationRetryState } from '../storage/translation-retry-repository'

// ─── helpers ─────────────────────────────────────────────────────────────────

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
  }
}

function makeDeps(overrides: Partial<RetryPassDeps> = {}): RetryPassDeps & {
  retryState: TranslationRetryState
  updatedCards: Array<{ id: string; patch: Partial<StoredCard> }>
} {
  let retryState: TranslationRetryState = {}
  const updatedCards: Array<{ id: string; patch: Partial<StoredCard> }> = []

  return {
    retryState,
    updatedCards,
    getPendingCards: vi.fn(async () => []),
    requestTranslation: vi.fn(async () => ({ ok: true as const, translation: 'перевод' })),
    updateCard: vi.fn(async (id, patch) => { updatedCards.push({ id, patch }) }),
    getRetryState: vi.fn(async () => retryState),
    setRetryState: vi.fn(async (s) => { retryState = s }),
    now: vi.fn(() => 1_000_000),
    ...overrides,
  }
}

// ─── backoff() ───────────────────────────────────────────────────────────────

describe('backoff()', () => {
  it('attempt 1 → BASE_BACKOFF_MS', () => {
    expect(backoff(1)).toBe(BASE_BACKOFF_MS)
  })

  it('attempt 2 → 2 × BASE_BACKOFF_MS', () => {
    expect(backoff(2)).toBe(BASE_BACKOFF_MS * 2)
  })

  it('attempt 3 → 4 × BASE_BACKOFF_MS', () => {
    expect(backoff(3)).toBe(BASE_BACKOFF_MS * 4)
  })

  it('large attempt → capped at MAX_BACKOFF_MS', () => {
    expect(backoff(100)).toBe(MAX_BACKOFF_MS)
  })
})

// ─── runRetryPass() ──────────────────────────────────────────────────────────

describe('runRetryPass()', () => {
  it('no pending cards → no translation calls, pendingRemaining=0', async () => {
    const deps = makeDeps({ getPendingCards: vi.fn(async () => []) })
    const result = await runRetryPass(deps)
    expect(deps.requestTranslation).not.toHaveBeenCalled()
    expect(result.pendingRemaining).toBe(0)
  })

  it('AC 7: skips card with null translation_lang', async () => {
    const card = makeCard('x', null)
    const deps = makeDeps({ getPendingCards: vi.fn(async () => [card]) })
    await runRetryPass(deps)
    expect(deps.requestTranslation).not.toHaveBeenCalled()
    expect(deps.updatedCards).toHaveLength(0)
  })

  it('null-lang card does not count toward pendingRemaining', async () => {
    const card = makeCard('x', null)
    const deps = makeDeps({ getPendingCards: vi.fn(async () => [card]) })
    const { pendingRemaining } = await runRetryPass(deps)
    expect(pendingRemaining).toBe(0)
  })

  it('success path: updateCard called with done + clears retry-state entry (AC 10)', async () => {
    const card = makeCard('a')
    const deps = makeDeps({ getPendingCards: vi.fn(async () => [card]) })
    await runRetryPass(deps)
    expect(deps.updatedCards).toEqual([
      { id: 'a', patch: { translation: 'перевод', translation_status: 'done', translation_lang: 'ru' } },
    ])
    expect(deps.setRetryState).toHaveBeenCalledWith({})
  })

  it('success path: pendingRemaining=0 after the only card succeeds (AC 9)', async () => {
    const card = makeCard('a')
    const deps = makeDeps({ getPendingCards: vi.fn(async () => [card]) })
    const { pendingRemaining } = await runRetryPass(deps)
    expect(pendingRemaining).toBe(0)
  })

  it('failure path: increments attempts and sets nextAttemptAt', async () => {
    const card = makeCard('a')
    const NOW = 1_000_000
    const deps = makeDeps({
      getPendingCards: vi.fn(async () => [card]),
      requestTranslation: vi.fn(async () => ({ ok: false as const, code: 'translation_unavailable' as const })),
      now: vi.fn(() => NOW),
    })
    await runRetryPass(deps)
    expect(deps.updatedCards).toHaveLength(0)
    expect(deps.setRetryState).toHaveBeenCalledWith({
      a: { attempts: 1, nextAttemptAt: NOW + backoff(1) },
    })
  })

  it('failure path: pendingRemaining=1 when card still has attempts left', async () => {
    const card = makeCard('a')
    const deps = makeDeps({
      getPendingCards: vi.fn(async () => [card]),
      requestTranslation: vi.fn(async () => ({ ok: false as const, code: 'translation_unavailable' as const })),
    })
    const { pendingRemaining } = await runRetryPass(deps)
    expect(pendingRemaining).toBe(1)
  })

  it('not-yet-due card is skipped but counts as remaining (AC 9)', async () => {
    const card = makeCard('a')
    const NOW = 1_000_000
    const deps = makeDeps({
      getPendingCards: vi.fn(async () => [card]),
      getRetryState: vi.fn(async () => ({ a: { attempts: 1, nextAttemptAt: NOW + 999_999 } })),
      now: vi.fn(() => NOW),
    })
    await runRetryPass(deps)
    expect(deps.requestTranslation).not.toHaveBeenCalled()
    // card is still pending and eligible → counted
    const { pendingRemaining } = await runRetryPass(deps)
    expect(pendingRemaining).toBe(1)
  })

  it('attempt cap reached: card skipped with no requestTranslation call', async () => {
    const card = makeCard('a')
    const deps = makeDeps({
      getPendingCards: vi.fn(async () => [card]),
      getRetryState: vi.fn(async () => ({ a: { attempts: MAX_ATTEMPTS, nextAttemptAt: 0 } })),
    })
    await runRetryPass(deps)
    expect(deps.requestTranslation).not.toHaveBeenCalled()
  })

  it('attempt cap reached: pendingRemaining=0 (AC 9 — alarm should stop)', async () => {
    const card = makeCard('a')
    const deps = makeDeps({
      getPendingCards: vi.fn(async () => [card]),
      getRetryState: vi.fn(async () => ({ a: { attempts: MAX_ATTEMPTS, nextAttemptAt: 0 } })),
    })
    const { pendingRemaining } = await runRetryPass(deps)
    expect(pendingRemaining).toBe(0)
  })

  it('AC 5: rebuild from storage — the queue FOLLOWS storage between passes, not in-memory state', async () => {
    // A revived worker reads storage every pass. Prove behavior tracks what
    // getPendingCards returns NOW, not a surviving list: pass 1 sees card 'a'
    // (fails → bookkeeping recorded); pass 2 sees an EMPTY store (card removed)
    // and must therefore make no further call and reconcile the stale entry away.
    // A broken impl that kept an in-memory queue would retry 'a' again in pass 2.
    const cardA = makeCard('a')
    const getPendingCards = vi
      .fn()
      .mockResolvedValueOnce([cardA]) // pass 1: storage has the card
      .mockResolvedValueOnce([]) // pass 2: storage emptied (card removed)
    const requestTranslation = vi.fn(async () => ({
      ok: false as const,
      code: 'translation_unavailable' as const,
    }))
    const deps = makeDeps({ getPendingCards, requestTranslation })

    await runRetryPass(deps)
    expect(requestTranslation).toHaveBeenCalledTimes(1) // tried card a

    await runRetryPass(deps)
    // pass 2 read an empty store → no further attempt, stale 'a' entry dropped.
    expect(requestTranslation).toHaveBeenCalledTimes(1) // unchanged
    const saved = (deps.setRetryState as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0]
    expect(saved).toEqual({})
  })

  it('AC 10: retry-state entry for a no-longer-pending card is dropped (reconcile)', async () => {
    // retryState has an entry for card 'b', but getPendingCards only returns card 'a'
    const card = makeCard('a')
    const staleEntry = { b: { attempts: 1, nextAttemptAt: 0 } }
    const deps = makeDeps({
      getPendingCards: vi.fn(async () => [card]),
      getRetryState: vi.fn(async () => ({ ...staleEntry })),
    })
    await runRetryPass(deps)
    const saved = (deps.setRetryState as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0]
    expect(saved).not.toHaveProperty('b')
  })

  it('multiple cards: success and failure in one pass', async () => {
    const cardA = makeCard('a')
    const cardB = makeCard('b')
    const deps = makeDeps({
      getPendingCards: vi.fn(async () => [cardA, cardB]),
      requestTranslation: vi.fn()
        .mockResolvedValueOnce({ ok: true as const, translation: 'ok-a' })
        .mockResolvedValueOnce({ ok: false as const, code: 'translation_unavailable' as const }),
    })
    const { pendingRemaining } = await runRetryPass(deps)
    expect(deps.updatedCards).toHaveLength(1)
    expect(deps.updatedCards[0].id).toBe('a')
    expect(pendingRemaining).toBe(1) // card b still pending
  })

  // ── non-retryable failures (P3) ──
  it('non-retryable failure (validation_failed) parks the card at the cap, not backoff', async () => {
    const card = makeCard('a')
    const NOW = 1_000_000
    const deps = makeDeps({
      getPendingCards: vi.fn(async () => [card]),
      requestTranslation: vi.fn(async () => ({ ok: false as const, code: 'validation_failed' as const })),
      now: vi.fn(() => NOW),
    })
    const { pendingRemaining } = await runRetryPass(deps)
    // parked at the cap (no backoff schedule), excluded from the alarm count
    expect(deps.setRetryState).toHaveBeenCalledWith({ a: { attempts: MAX_ATTEMPTS, nextAttemptAt: NOW } })
    expect(pendingRemaining).toBe(0)
  })

  it('a parked non-retryable card makes no further requestTranslation call on the next pass', async () => {
    const card = makeCard('a')
    const requestTranslation = vi.fn(async () => ({ ok: false as const, code: 'validation_failed' as const }))
    const deps = makeDeps({ getPendingCards: vi.fn(async () => [card]), requestTranslation })
    await runRetryPass(deps) // parks at the cap
    await runRetryPass(deps) // already capped → skipped
    expect(requestTranslation).toHaveBeenCalledTimes(1)
  })

  // ── per-card error isolation (P1) ──
  it('a thrown updateCard on one card does not abort the pass or lose other cards bookkeeping', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const cardA = makeCard('a')
    const cardB = makeCard('b')
    const NOW = 1_000_000
    const deps = makeDeps({
      getPendingCards: vi.fn(async () => [cardA, cardB]),
      requestTranslation: vi.fn()
        .mockResolvedValueOnce({ ok: true as const, translation: 'ok-a' }) // a translates ok…
        .mockResolvedValueOnce({ ok: false as const, code: 'translation_unavailable' as const }),
      updateCard: vi.fn(async (id) => {
        if (id === 'a') throw new Error('quota exceeded') // …but its storage write fails
      }),
      now: vi.fn(() => NOW),
    })

    // The whole pass must not reject because one card's write threw.
    const { pendingRemaining } = await runRetryPass(deps)

    // card b's transient failure was still recorded (pass reached setRetryState).
    const saved = (deps.setRetryState as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0]
    expect(saved).toHaveProperty('b')
    expect(saved.b.attempts).toBe(1)
    // card a's success never persisted (write threw) → it stays eligible.
    expect(saved).not.toHaveProperty('a')
    expect(pendingRemaining).toBe(2)
    errSpy.mockRestore()
  })
})
