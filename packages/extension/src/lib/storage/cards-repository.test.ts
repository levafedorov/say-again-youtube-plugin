import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { StoredCard } from './card'

// In-memory fake for the WXT storage item. `setValue` yields a microtask before
// committing so a read-modify-write genuinely spans async boundaries — this is
// what lets the concurrency tests below distinguish a serialized queue from the
// old "both reads see the same snapshot, last write wins" clobber. A card with
// id `__boom__` makes the write reject, to exercise the queue's error recovery.
let store: StoredCard[] = []

vi.mock('wxt/storage', () => ({
  storage: {
    defineItem: () => ({
      getValue: async () => store,
      setValue: async (v: StoredCard[]) => {
        await Promise.resolve()
        if (v.some((c) => c?.id === '__boom__')) throw new Error('boom')
        store = v
      },
    }),
  },
}))

import { getAll, add, remove } from './cards-repository'

function makeCard(id: string): StoredCard {
  return {
    id,
    phrase_text: id,
    platform: 'youtube',
    video_id: 'v',
    video_title: 't',
    video_url: 'u',
    timestamp_seconds: 0,
    created_at: '2026-01-01T00:00:00.000Z',
    translation: null,
    translation_status: 'pending',
    translation_lang: null,
  }
}

describe('cards-repository write serialization (T-29)', () => {
  beforeEach(() => {
    store = []
  })

  it('serializes concurrent adds — neither clobbers the other', async () => {
    await Promise.all([add(makeCard('a')), add(makeCard('b'))])
    expect((await getAll()).map((c) => c.id).sort()).toEqual(['a', 'b'])
  })

  it('getAll awaits an in-flight add (hydrate reads after the write lands)', async () => {
    const pending = add(makeCard('a')) // not awaited — still in flight
    const cards = await getAll()
    expect(cards.map((c) => c.id)).toContain('a')
    await pending
  })

  it('remove queued during a pending add still applies in order', async () => {
    const pending = add(makeCard('a'))
    await remove('a')
    await pending
    expect(await getAll()).toEqual([])
  })

  it('add prepends newest-first', async () => {
    await add(makeCard('a'))
    await add(makeCard('b'))
    expect((await getAll()).map((c) => c.id)).toEqual(['b', 'a'])
  })

  it('a failed write rejects to the caller but does not wedge the queue', async () => {
    await expect(add(makeCard('__boom__'))).rejects.toThrow('boom')
    await add(makeCard('ok'))
    expect((await getAll()).map((c) => c.id)).toEqual(['ok'])
  })
})
