import { describe, it, expect, vi, beforeEach } from 'vitest'

// Stateful mock of wxt/storage so the read-modify-write ops (enqueue/dequeue) can be
// exercised end to end, not just the pure `coalesce` reducer. `store.ops` is the backing
// value; getValue reads it, setValue replaces it.
const store = vi.hoisted(() => ({ ops: [] as unknown[] }))
vi.mock('wxt/storage', () => ({
  storage: {
    defineItem: () => ({
      getValue: vi.fn(async () => store.ops),
      setValue: vi.fn(async (v: unknown[]) => {
        store.ops = v
      }),
      watch: vi.fn(() => () => {}),
    }),
  },
}))

import { coalesce, dequeue } from './outbox-repository'
import type { OutboxOp } from './outbox-repository'
import type { Card } from '@say-again/shared'

const card1: Card = {
  id: 'aaaaaaaa-0000-4000-8000-000000000001',
  platform: 'youtube',
  video_id: 'v1',
  video_title: 'Video 1',
  video_url: 'https://youtube.com/v1',
  phrase_text: 'hello',
  timestamp_seconds: 10,
  created_at: '2026-01-01T00:00:00.000Z',
  translation: null,
  translation_status: 'pending',
  translation_lang: null,
}

const card2: Card = {
  ...card1,
  id: 'bbbbbbbb-0000-4000-8000-000000000002',
  phrase_text: 'world',
}

// Same card id as card1 but with a finished translation — the version a retry pass
// coalesces into the queue after the initial null-translation create was snapshotted.
const card1Done: Card = {
  ...card1,
  translation: 'привет',
  translation_status: 'done',
  translation_lang: 'ru',
}

describe('coalesce — create + delete cancellation (AC4)', () => {
  it('create then delete of same id → neither op remains', () => {
    const ops: OutboxOp[] = [{ kind: 'create', card: card1 }]
    const result = coalesce(ops, { kind: 'delete', id: card1.id })
    expect(result).toHaveLength(0)
  })

  it('delete of id with no pending create → delete is added', () => {
    const ops: OutboxOp[] = []
    const result = coalesce(ops, { kind: 'delete', id: card1.id })
    expect(result).toEqual([{ kind: 'delete', id: card1.id }])
  })

  it('create of already-pending id → deduplicates (replaces)', () => {
    const ops: OutboxOp[] = [{ kind: 'create', card: card1 }]
    const updatedCard = { ...card1, video_title: 'Updated' }
    const result = coalesce(ops, { kind: 'create', card: updatedCard })
    expect(result).toHaveLength(1)
    expect((result[0] as { kind: 'create'; card: Card }).card.video_title).toBe('Updated')
  })

  it('ops for different ids are preserved independently', () => {
    const ops: OutboxOp[] = [{ kind: 'create', card: card1 }]
    const result = coalesce(ops, { kind: 'delete', id: card2.id })
    expect(result).toHaveLength(2)
    expect(result[0]).toEqual({ kind: 'create', card: card1 })
    expect(result[1]).toEqual({ kind: 'delete', id: card2.id })
  })

  it('delete then another delete for same id → deduplicates', () => {
    const ops: OutboxOp[] = [{ kind: 'delete', id: card1.id }]
    const result = coalesce(ops, { kind: 'delete', id: card1.id })
    expect(result).toHaveLength(1)
    expect(result[0]).toEqual({ kind: 'delete', id: card1.id })
  })

  it('multiple creates then delete of one → only cancel the matched pair', () => {
    const ops: OutboxOp[] = [
      { kind: 'create', card: card1 },
      { kind: 'create', card: card2 },
    ]
    const result = coalesce(ops, { kind: 'delete', id: card1.id })
    expect(result).toHaveLength(1)
    expect((result[0] as { kind: 'create'; card: Card }).card.id).toBe(card2.id)
  })

  it('empty queue + create → single create', () => {
    const result = coalesce([], { kind: 'create', card: card1 })
    expect(result).toEqual([{ kind: 'create', card: card1 }])
  })
})

describe('dequeue — content-matched removal (create race safety)', () => {
  beforeEach(() => {
    store.ops = []
  })

  it('removes the exact create that was sent (no concurrent update)', async () => {
    store.ops = [{ kind: 'create', card: card1 }]
    await dequeue({ kind: 'create', card: card1 })
    expect(store.ops).toEqual([])
  })

  it('does NOT drop a newer create (finished translation) for the same id while dequeuing the sent null one', async () => {
    // Race: the SyncEngine sent create(card1, translation=null); meanwhile a retry pass
    // coalesced create(card1, translation=done) into the queue. Dequeuing the SENT (null)
    // op must leave the fresh (done) op so it still reaches the cloud on the next pass.
    store.ops = [{ kind: 'create', card: card1Done }]
    await dequeue({ kind: 'create', card: card1 })
    expect(store.ops).toEqual([{ kind: 'create', card: card1Done }])
  })

  it('removes a delete op by id', async () => {
    store.ops = [{ kind: 'delete', id: card1.id }]
    await dequeue({ kind: 'delete', id: card1.id })
    expect(store.ops).toEqual([])
  })
})
