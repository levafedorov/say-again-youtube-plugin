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
import type { Card, SrsState } from '@say-again/shared'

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

// ---------------------------------------------------------------------------
// Epic 12 (DD-26): the `review` op — a rating is not a re-create.
// ---------------------------------------------------------------------------

const stateAt = (iso: string, over: Partial<SrsState> = {}): SrsState => ({
  due_at: '2026-08-01T00:00:00.000Z',
  interval_days: 4,
  ease: 2.5,
  reps: 1,
  reviewed_at: iso,
  ...over,
})

describe('coalesce — review ops', () => {
  it('queues a rating for a card the cloud already has', () => {
    const op: OutboxOp = { kind: 'review', id: card1.id, state: stateAt('2026-07-24T12:00:00.000Z') }
    expect(coalesce([], op)).toEqual([op])
  })

  it('folds a rating into a pending create instead of queueing an op that would 404', () => {
    // The card has not reached the cloud yet, so there is no row to PATCH.
    const state = stateAt('2026-07-24T12:00:00.000Z')
    const out = coalesce([{ kind: 'create', card: card1 }], { kind: 'review', id: card1.id, state })
    expect(out).toHaveLength(1)
    expect(out[0].kind).toBe('create')
    const folded = out[0] as { kind: 'create'; card: Card }
    expect(folded.card.srs_due_at).toBe(state.due_at)
    expect(folded.card.srs_reviewed_at).toBe(state.reviewed_at)
    expect(folded.card.phrase_text).toBe(card1.phrase_text)
  })

  it('keeps only the newest rating for a card', () => {
    const older: OutboxOp = { kind: 'review', id: card1.id, state: stateAt('2026-07-24T10:00:00.000Z', { interval_days: 1 }) }
    const newer: OutboxOp = { kind: 'review', id: card1.id, state: stateAt('2026-07-24T12:00:00.000Z', { interval_days: 9 }) }
    expect(coalesce([older], newer)).toEqual([newer])
    // …and an out-of-order arrival does not overwrite the newer one.
    expect(coalesce([newer], older)).toEqual([newer])
  })

  it('does not collapse ratings for different cards', () => {
    const a: OutboxOp = { kind: 'review', id: card1.id, state: stateAt('2026-07-24T12:00:00.000Z') }
    const b: OutboxOp = { kind: 'review', id: card2.id, state: stateAt('2026-07-24T12:00:01.000Z') }
    expect(coalesce([a], b)).toEqual([a, b])
  })

  it('a delete cancels a pending rating for that card — a rating must not resurrect it', () => {
    const review: OutboxOp = { kind: 'review', id: card1.id, state: stateAt('2026-07-24T12:00:00.000Z') }
    const out = coalesce([review], { kind: 'delete', id: card1.id })
    expect(out).toEqual([{ kind: 'delete', id: card1.id }])
  })

  it('create + rating + delete of the same id cancel to nothing', () => {
    let ops: OutboxOp[] = coalesce([], { kind: 'create', card: card1 })
    ops = coalesce(ops, { kind: 'review', id: card1.id, state: stateAt('2026-07-24T12:00:00.000Z') })
    ops = coalesce(ops, { kind: 'delete', id: card1.id })
    expect(ops).toEqual([])
  })
})

describe('dequeue — review ops', () => {
  it('removes the rating that was actually sent', async () => {
    const op: OutboxOp = { kind: 'review', id: card1.id, state: stateAt('2026-07-24T12:00:00.000Z') }
    store.ops = [op]
    await dequeue(op)
    expect(store.ops).toEqual([])
  })

  it('leaves a newer rating queued when dequeuing the one that was in flight', async () => {
    const sent: OutboxOp = { kind: 'review', id: card1.id, state: stateAt('2026-07-24T10:00:00.000Z') }
    const newer: OutboxOp = { kind: 'review', id: card1.id, state: stateAt('2026-07-24T12:00:00.000Z') }
    store.ops = [newer]
    await dequeue(sent)
    expect(store.ops).toEqual([newer])
  })
})
