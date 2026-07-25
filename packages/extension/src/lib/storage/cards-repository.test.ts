import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { StoredCard } from './card'

// In-memory fake for the WXT storage item. `setValue` yields a microtask before
// committing so a read-modify-write genuinely spans async boundaries — this is
// what lets the concurrency tests below distinguish a serialized queue from the
// old "both reads see the same snapshot, last write wins" clobber. A card with
// id `__boom__` makes the write reject, to exercise the queue's error recovery.
let store: StoredCard[] = []
const watchCallbacks = new Set<(v: StoredCard[] | null) => void>()

vi.mock('wxt/storage', () => ({
  storage: {
    defineItem: () => ({
      getValue: async () => store,
      setValue: async (v: StoredCard[]) => {
        await Promise.resolve()
        if (v.some((c) => c?.id === '__boom__')) throw new Error('boom')
        store = v
        // NOTE (fidelity gap): this fires watch callbacks synchronously at the
        // end of setValue. Real WXT/`chrome.storage.onChanged` dispatches them on
        // a LATER turn (async). Code whose correctness depends on watch ordering
        // relative to the post-`setValue` line (e.g. the App.vue/phrases `save()`
        // dedup) is NOT faithfully exercised here — verify those paths manually.
        watchCallbacks.forEach((cb) => cb(store))
      },
      watch: (cb: (v: StoredCard[] | null) => void) => {
        watchCallbacks.add(cb)
        return () => watchCallbacks.delete(cb)
      },
    }),
  },
}))

import { getAll, add, remove, update, setAll, watch, stampLanguageOnPending, mergeFromCloud, migrateCardsV1ToV2, migrateCardsV2ToV3 } from './cards-repository'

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
    watchCallbacks.clear()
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

describe('update()', () => {
  beforeEach(() => {
    store = []
    watchCallbacks.clear()
  })

  it('patches the matching card in place', async () => {
    await add(makeCard('a'))
    await update('a', { translation: 'привет', translation_status: 'done' })
    const cards = await getAll()
    expect(cards[0]).toMatchObject({ id: 'a', translation: 'привет', translation_status: 'done' })
  })

  it('no-op when id is absent (card deleted meanwhile)', async () => {
    await add(makeCard('a'))
    await update('missing', { translation: 'x', translation_status: 'done' })
    const cards = await getAll()
    expect(cards).toHaveLength(1)
    expect(cards[0].id).toBe('a')
    expect(cards[0].translation).toBeNull()
  })

  it('serialized through write-chain — concurrent update and add do not clobber each other', async () => {
    await add(makeCard('a'))
    await Promise.all([
      update('a', { translation: 'патч', translation_status: 'done' }),
      add(makeCard('b')),
    ])
    const ids = (await getAll()).map((c) => c.id).sort()
    expect(ids).toEqual(['a', 'b'])
    const a = (await getAll()).find((c) => c.id === 'a')
    expect(a?.translation).toBe('патч')
  })
})

describe('setAll()', () => {
  beforeEach(() => {
    store = []
    watchCallbacks.clear()
  })

  it('replaces the entire card list (hydration path)', async () => {
    await add(makeCard('a'))
    await setAll([makeCard('x'), makeCard('y')])
    expect((await getAll()).map((c) => c.id)).toEqual(['x', 'y'])
  })

  it('setAll to empty list clears all cards', async () => {
    await add(makeCard('a'))
    await setAll([])
    expect(await getAll()).toEqual([])
  })

  it('serialized through write-chain — setAll that follows a pending add wins', async () => {
    const pending = add(makeCard('a'))
    await setAll([makeCard('x')])
    await pending
    expect((await getAll()).map((c) => c.id)).toEqual(['x'])
  })
})

describe('stampLanguageOnPending() — Story 6.3 AC-67 back-fill', () => {
  beforeEach(() => {
    store = []
    watchCallbacks.clear()
  })

  it('stamps the language onto null-lang pending cards and returns them', async () => {
    await setAll([makeCard('a'), makeCard('b')]) // both null-lang pending
    const stamped = await stampLanguageOnPending('ru')

    expect(stamped.map((c) => c.id).sort()).toEqual(['a', 'b'])
    expect(stamped.every((c) => c.translation_lang === 'ru')).toBe(true)
    // Persisted: a fresh read sees the stamped language, status still pending.
    const cards = await getAll()
    expect(cards.every((c) => c.translation_lang === 'ru' && c.translation_status === 'pending')).toBe(true)
  })

  it('leaves cards that already have a language OR are done untouched', async () => {
    const withLang = { ...makeCard('a'), translation_lang: 'en' } // already lang'd
    const done = { ...makeCard('b'), translation_status: 'done' as const, translation: 'x' }
    const stuck = makeCard('c') // null-lang pending — the only target
    await setAll([withLang, done, stuck])

    const stamped = await stampLanguageOnPending('ru')

    expect(stamped.map((c) => c.id)).toEqual(['c'])
    const cards = await getAll()
    expect(cards.find((c) => c.id === 'a')?.translation_lang).toBe('en') // unchanged
    expect(cards.find((c) => c.id === 'b')?.translation_lang).toBeNull() // unchanged
    expect(cards.find((c) => c.id === 'c')?.translation_lang).toBe('ru') // stamped
  })

  it('is a no-op (returns [], no write/watch) when nothing matches', async () => {
    const done = { ...makeCard('a'), translation_status: 'done' as const, translation: 'x', translation_lang: 'en' }
    await setAll([done])
    const received: StoredCard[][] = []
    watch((cards) => received.push(cards))

    const stamped = await stampLanguageOnPending('ru')

    expect(stamped).toEqual([])
    expect(received).toHaveLength(0) // no setValue → no watch event
  })

  it('writes ONCE for many stamped cards (single storage event, not per-card)', async () => {
    await setAll([makeCard('a'), makeCard('b'), makeCard('c')])
    const received: StoredCard[][] = []
    watch((cards) => received.push(cards))

    await stampLanguageOnPending('ru')

    expect(received).toHaveLength(1) // one batched write, not three
  })
})

describe('watch()', () => {
  beforeEach(() => {
    store = []
    watchCallbacks.clear()
  })

  it('callback fires when a card is added', async () => {
    const received: StoredCard[][] = []
    watch((cards) => received.push(cards))
    await add(makeCard('a'))
    expect(received).toHaveLength(1)
    expect(received[0].map((c) => c.id)).toContain('a')
  })

  it('returns an unwatch function that stops callbacks', async () => {
    const received: StoredCard[][] = []
    const unwatch = watch((cards) => received.push(cards))
    unwatch()
    await add(makeCard('a'))
    expect(received).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------
// Epic 12 (DD-24 / DD-26): the v1 -> v2 migration and the merging hydration write.
// ---------------------------------------------------------------------------

describe('migrateCardsV1ToV2 (DD-24)', () => {
  const v1 = (id: string, created: string) => ({
    id,
    phrase_text: id,
    platform: 'youtube' as const,
    video_id: 'v',
    video_title: 't',
    video_url: 'u',
    timestamp_seconds: 0,
    created_at: created,
    translation: 'a translation',
    translation_status: 'done' as const,
    translation_lang: 'es',
  })

  it('adds the five fields and makes each card due at its own save moment', () => {
    const [a, b] = migrateCardsV1ToV2([
      v1('a', '2026-01-01T00:00:00.000Z'),
      v1('b', '2026-06-01T00:00:00.000Z'),
    ])
    expect(a.srs_due_at).toBe('2026-01-01T00:00:00.000Z')
    expect(b.srs_due_at).toBe('2026-06-01T00:00:00.000Z')
    for (const c of [a, b]) {
      expect(c.srs_interval_days).toBe(0)
      expect(c.srs_ease).toBe(2.5)
      expect(c.srs_reps).toBe(0)
      expect(c.srs_reviewed_at).toBeNull()
    }
  })

  it('preserves every pre-existing field', () => {
    const [migrated] = migrateCardsV1ToV2([v1('a', '2026-01-01T00:00:00.000Z')])
    expect(migrated.translation).toBe('a translation')
    expect(migrated.translation_status).toBe('done')
    expect(migrated.translation_lang).toBe('es')
    expect(migrated.video_url).toBe('u')
  })

  it('is idempotent — re-running it does not reset an already-scheduled card', () => {
    const once = migrateCardsV1ToV2([v1('a', '2026-01-01T00:00:00.000Z')])
    const rated = [{ ...once[0], srs_due_at: '2026-09-09T00:00:00.000Z', srs_reps: 3, srs_reviewed_at: '2026-08-08T00:00:00.000Z' }]
    expect(migrateCardsV1ToV2(rated as never)).toEqual(rated)
  })

  it('handles an empty or absent list', () => {
    expect(migrateCardsV1ToV2([])).toEqual([])
    expect(migrateCardsV1ToV2(null)).toEqual([])
  })
})

describe('mergeFromCloud (DD-26)', () => {
  beforeEach(() => {
    store = []
  })

  it('keeps a newer local rating while taking the cloud list and its other fields', async () => {
    const local = { ...makeCard('a'), srs_reviewed_at: '2026-07-24T12:00:00.000Z', srs_interval_days: 9 }
    store = [local, makeCard('deleted-in-cloud')]
    const cloud = [{ ...makeCard('a'), translation: 'from cloud', srs_reviewed_at: '2026-07-01T00:00:00.000Z', srs_interval_days: 1 }]

    await mergeFromCloud(cloud)

    expect(store.map((c) => c.id)).toEqual(['a'])
    expect(store[0].translation).toBe('from cloud')
    expect(store[0].srs_interval_days).toBe(9)
  })

  it('does not lose a rating written concurrently with the hydrate', async () => {
    // The whole reason mergeFromCloud does read-merge-write inside the write chain:
    // with a getAll() + setAll() pair, this update would land in the gap and vanish.
    store = [makeCard('a')]
    const cloud = [{ ...makeCard('a'), srs_reviewed_at: null as string | null }]

    const hydrate = mergeFromCloud(cloud)
    const rate = update('a', { srs_reviewed_at: '2026-07-24T12:00:00.000Z', srs_interval_days: 4 })
    await Promise.all([hydrate, rate])

    expect(store[0].srs_reviewed_at).toBe('2026-07-24T12:00:00.000Z')
    expect(store[0].srs_interval_days).toBe(4)
  })
})

describe('migrateCardsV2ToV3 (the stored phrase end)', () => {
  it('gives every existing card a null end, so they fall back to the shared span', () => {
    const migrated = migrateCardsV2ToV3([makeCard('a'), makeCard('b')] as never)
    expect(migrated.map((c) => c.phrase_end_seconds)).toEqual([null, null])
  })

  it('preserves every other field', () => {
    const [c] = migrateCardsV2ToV3([{ ...makeCard('a'), srs_reps: 4 }] as never)
    expect(c.id).toBe('a')
    expect(c.srs_reps).toBe(4)
    expect(c.phrase_text).toBe('a')
  })

  it('never overwrites an end a card already carries', () => {
    const [c] = migrateCardsV2ToV3([{ ...makeCard('a'), phrase_end_seconds: 12.5 }] as never)
    expect(c.phrase_end_seconds).toBe(12.5)
  })

  it('handles an empty or absent list', () => {
    expect(migrateCardsV2ToV3([])).toEqual([])
    expect(migrateCardsV2ToV3(null)).toEqual([])
  })
})
