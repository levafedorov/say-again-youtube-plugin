import { describe, it, expect, vi } from 'vitest'
import { runSyncPass } from './sync-engine'
import type { SyncPassDeps } from './sync-engine'
import type { Card } from '@say-again/shared'
import type { AuthSession } from '@say-again/shared'
import type { OutboxOp } from '../storage/outbox-repository'

const SESSION: AuthSession = {
  accessToken: 'test-token',
  refreshToken: 'refresh',
  expiresAt: 9999999999,
  user: { id: 'user-1', email: 'u@example.com' },
}

const CARD: Card = {
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  platform: 'youtube',
  video_id: 'v1',
  video_title: 'T',
  video_url: 'https://youtube.com/v1',
  phrase_text: 'hello',
  timestamp_seconds: 5,
  created_at: '2026-01-01T00:00:00.000Z',
  translation: null,
  translation_status: 'pending',
  translation_lang: null,
}

function makeDeps(overrides: Partial<SyncPassDeps> = {}): SyncPassDeps {
  return {
    getSession: vi.fn(async () => SESSION),
    getOutbox: vi.fn(async () => []),
    dequeueOp: vi.fn(async () => {}),
    postCard: vi.fn(async () => ({ ok: true as const })),
    deleteCard: vi.fn(async () => ({ ok: true as const })),
    listCards: vi.fn(async () => ({ ok: true as const, cards: [CARD] })),
    applyHydration: vi.fn(async () => {}),
    ...overrides,
  }
}

describe('runSyncPass — inactive without session (AC12)', () => {
  it('returns inactive and makes no API calls when no session', async () => {
    const deps = makeDeps({ getSession: vi.fn(async () => null) })
    const result = await runSyncPass(deps)
    expect(result.status).toBe('inactive')
    expect(deps.postCard).not.toHaveBeenCalled()
    expect(deps.listCards).not.toHaveBeenCalled()
    expect(deps.applyHydration).not.toHaveBeenCalled()
  })
})

describe('runSyncPass — flush-before-hydrate ordering (AC5)', () => {
  it('with no outbox ops: hydrates after empty flush', async () => {
    const deps = makeDeps({ getOutbox: vi.fn(async () => []) })
    const result = await runSyncPass(deps)
    expect(deps.applyHydration).toHaveBeenCalledWith([CARD])
    expect(result.hydrated).toBe(true)
  })

  it('with successful create op: dequeues, then hydrates (AC5)', async () => {
    const createOp: OutboxOp = { kind: 'create', card: CARD }
    const callOrder: string[] = []
    const deps = makeDeps({
      getOutbox: vi.fn(async () => [createOp]),
      postCard: vi.fn(async () => { callOrder.push('post'); return { ok: true as const } }),
      dequeueOp: vi.fn(async () => { callOrder.push('dequeue') }),
      applyHydration: vi.fn(async () => { callOrder.push('hydrate') }),
    })
    await runSyncPass(deps)
    expect(callOrder).toEqual(['post', 'dequeue', 'hydrate'])
  })

  it('failed op: op stays queued and hydrate is SKIPPED (AC5/AC6)', async () => {
    const createOp: OutboxOp = { kind: 'create', card: CARD }
    const deps = makeDeps({
      getOutbox: vi.fn(async () => [createOp]),
      postCard: vi.fn(async () => ({ ok: false as const, code: 'service_unavailable' as const })),
    })
    const result = await runSyncPass(deps)
    expect(deps.dequeueOp).not.toHaveBeenCalled()
    expect(deps.applyHydration).not.toHaveBeenCalled()
    expect(result.failedCount).toBe(1)
    expect(result.hydrated).toBe(false)
  })

  it('401 on flush: op stays queued, no refresh attempted (AC12)', async () => {
    const deleteOp: OutboxOp = { kind: 'delete', id: CARD.id }
    const deps = makeDeps({
      getOutbox: vi.fn(async () => [deleteOp]),
      deleteCard: vi.fn(async () => ({ ok: false as const, code: 'unauthenticated' as const })),
    })
    const result = await runSyncPass(deps)
    expect(deps.dequeueOp).not.toHaveBeenCalled()
    expect(result.failedCount).toBe(1)
  })

  it('delete op: calls deleteCard and dequeues on success (AC3)', async () => {
    const deleteOp: OutboxOp = { kind: 'delete', id: CARD.id }
    const deps = makeDeps({
      getOutbox: vi.fn(async () => [deleteOp]),
    })
    await runSyncPass(deps)
    expect(deps.deleteCard).toHaveBeenCalledWith('test-token', CARD.id)
    expect(deps.dequeueOp).toHaveBeenCalledWith(deleteOp)
  })

  it('network error: op stays queued (AC6)', async () => {
    const createOp: OutboxOp = { kind: 'create', card: CARD }
    const deps = makeDeps({
      getOutbox: vi.fn(async () => [createOp]),
      postCard: vi.fn(async () => { throw new Error('network failure') }),
    })
    const result = await runSyncPass(deps)
    expect(deps.dequeueOp).not.toHaveBeenCalled()
    expect(result.failedCount).toBe(1)
  })
})

describe('runSyncPass — limit_reached backstop (Story 4.2, AC6 — align-on-403)', () => {
  it('drops the rejected op and HYDRATES so local converges to the server list', async () => {
    const createOp: OutboxOp = { kind: 'create', card: CARD }
    // Server rejects the create (already at the free cap) and its authoritative
    // list does NOT contain the rejected card.
    const deps = makeDeps({
      getOutbox: vi.fn(async () => [createOp]),
      postCard: vi.fn(async () => ({ ok: false as const, code: 'limit_reached' as const })),
      listCards: vi.fn(async () => ({ ok: true as const, cards: [] })),
    })
    const result = await runSyncPass(deps)
    // Non-transient → dequeued so it never retries (does NOT hammer the outbox).
    expect(deps.dequeueOp).toHaveBeenCalledWith(createOp)
    // NOT counted as a transient failure — so the pass proceeds to hydrate.
    expect(result.failedCount).toBe(0)
    // Align-on-403: the local list converges to the server's authoritative list,
    // reconciling the rejected card away rather than leaving a local-only orphan.
    expect(deps.applyHydration).toHaveBeenCalledWith([])
    expect(result.hydrated).toBe(true)
  })

  it('a limit_reached on ONE create drops only that op; a sibling success flushes, then hydrates', async () => {
    const CARD_2: Card = { ...CARD, id: 'aaaaaaaa-0000-4000-8000-000000000002' }
    const okOp: OutboxOp = { kind: 'create', card: CARD }
    const limitOp: OutboxOp = { kind: 'create', card: CARD_2 }
    const deps = makeDeps({
      getOutbox: vi.fn(async () => [okOp, limitOp]),
      postCard: vi.fn(async (_t, card) =>
        card.id === CARD_2.id
          ? ({ ok: false as const, code: 'limit_reached' as const })
          : ({ ok: true as const }),
      ),
    })
    const result = await runSyncPass(deps)
    expect(deps.dequeueOp).toHaveBeenCalledWith(okOp)
    expect(deps.dequeueOp).toHaveBeenCalledWith(limitOp)
    expect(result.flushedCount).toBe(1)
    // Outbox fully drained (one flushed, one dropped) → the pass hydrates and aligns.
    expect(deps.applyHydration).toHaveBeenCalled()
    expect(result.hydrated).toBe(true)
  })
})
