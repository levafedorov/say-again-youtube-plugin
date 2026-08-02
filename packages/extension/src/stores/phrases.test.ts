import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import type { StoredCard } from '../lib/storage/card'
import type { TranslationSnapshot } from '../lib/storage/card'
import type { SelectedPhrase } from '../lib/capture/use-subtitle-capture'
import type { VideoInfo } from '../lib/adapters/video-player-adapter'

vi.mock('../lib/storage/cards-repository', () => ({
  getAll: vi.fn(),
  add: vi.fn(),
  remove: vi.fn(),
}))

// Mock outbox-repository — not under test in phrases.test.ts (AC14).
vi.mock('../lib/storage/outbox-repository', () => ({
  enqueue: vi.fn(async () => {}),
}))

// The analytics seam (DD-32), mocked for the same reason as the two above plus one: the
// real module pulls in `wxt/storage`, whose `defineItem` fires a floating read at module
// scope, and this suite runs in a `node` environment with no `browser` global — so the
// rejection lands inside WXT where nothing here can catch it.
vi.mock('../lib/analytics/track', () => ({ track: vi.fn(), trackError: vi.fn() }))

import * as repo from '../lib/storage/cards-repository'
import { usePhrasesStore, FREE_CARD_LIMIT, CardLimitReachedError } from './phrases'
import { useAuthStore } from './auth'

const phrase: SelectedPhrase = { text: 'hello', timestamp: 5, x: 0, y: 0 }
const info: VideoInfo = {
  platform: 'youtube',
  videoId: 'vid1',
  videoTitle: 'Title',
  videoUrl: 'https://www.youtube.com/watch?v=vid1',
}
const pendingSnapshot: TranslationSnapshot = { translation: null, status: 'pending', lang: null }
const doneSnapshot: TranslationSnapshot = { translation: 'привет', status: 'done', lang: 'ru' }

function makeCard(id: string, overrides: Partial<StoredCard> = {}): StoredCard {
  return {
    id,
    phrase_text: 'existing',
    platform: 'youtube',
    video_id: 'old',
    video_title: 'Old',
    video_url: 'https://www.youtube.com/watch?v=old',
    timestamp_seconds: 1,
    created_at: '2026-01-01T00:00:00.000Z',
    translation: null,
    translation_status: 'pending',
    translation_lang: null,
    ...overrides,
  }
}

describe('phrases store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('hydrate() populates cards from repo.getAll', async () => {
    const existing = [makeCard('a'), makeCard('b')]
    vi.mocked(repo.getAll).mockResolvedValue(existing)

    const store = usePhrasesStore()
    await store.hydrate()

    expect(repo.getAll).toHaveBeenCalledOnce()
    expect(store.cards).toEqual(existing)
  })

  it('save() calls repo.add and prepends the new card (newest-first)', async () => {
    vi.mocked(repo.getAll).mockResolvedValue([makeCard('a')])
    vi.mocked(repo.add).mockResolvedValue()

    const store = usePhrasesStore()
    await store.hydrate()
    await store.save(phrase, info, pendingSnapshot)

    expect(repo.add).toHaveBeenCalledOnce()
    const added = vi.mocked(repo.add).mock.calls[0][0]
    expect(added.phrase_text).toBe('hello')
    expect(added.video_id).toBe('vid1')

    expect(store.cards).toHaveLength(2)
    expect(store.cards[0].id).toBe(added.id)
    expect(store.cards[1].id).toBe('a')
  })

  it('save() threads the done snapshot into the card', async () => {
    vi.mocked(repo.add).mockResolvedValue()
    const store = usePhrasesStore()

    await store.save(phrase, info, doneSnapshot)

    const added = vi.mocked(repo.add).mock.calls[0][0]
    expect(added.translation).toBe('привет')
    expect(added.translation_status).toBe('done')
    expect(added.translation_lang).toBe('ru')
  })

  it('save() threads a pending snapshot (in-flight save) into the card', async () => {
    vi.mocked(repo.add).mockResolvedValue()
    const store = usePhrasesStore()
    const snapshot: TranslationSnapshot = { translation: null, status: 'pending', lang: 'ru' }

    await store.save(phrase, info, snapshot)

    const added = vi.mocked(repo.add).mock.calls[0][0]
    expect(added.translation).toBeNull()
    expect(added.translation_status).toBe('pending')
    expect(added.translation_lang).toBe('ru')
  })

  it('save() awaits the write before reflecting the card in memory', async () => {
    let resolveAdd: () => void = () => {}
    vi.mocked(repo.add).mockReturnValue(new Promise<void>((r) => { resolveAdd = r }))

    const store = usePhrasesStore()
    const pending = store.save(phrase, info, pendingSnapshot)

    expect(store.cards).toHaveLength(0)
    resolveAdd()
    await pending
    expect(store.cards).toHaveLength(1)
  })

  it('remove() calls repo.remove and drops the card from memory', async () => {
    vi.mocked(repo.getAll).mockResolvedValue([makeCard('a'), makeCard('b')])
    vi.mocked(repo.remove).mockResolvedValue()

    const store = usePhrasesStore()
    await store.hydrate()
    await store.remove('a')

    expect(repo.remove).toHaveBeenCalledWith('a')
    expect(store.cards.map((c) => c.id)).toEqual(['b'])
  })

  it('remove() of an absent id leaves cards unchanged', async () => {
    vi.mocked(repo.getAll).mockResolvedValue([makeCard('a')])
    vi.mocked(repo.remove).mockResolvedValue()

    const store = usePhrasesStore()
    await store.hydrate()
    await store.remove('missing')

    expect(store.cards.map((c) => c.id)).toEqual(['a'])
  })

  it('byNewest sorts by created_at descending regardless of insertion order', async () => {
    vi.mocked(repo.getAll).mockResolvedValue([
      makeCard('older', { created_at: '2026-01-01T00:00:00.000Z' }),
      makeCard('newest', { created_at: '2026-03-01T00:00:00.000Z' }),
      makeCard('middle', { created_at: '2026-02-01T00:00:00.000Z' }),
    ])

    const store = usePhrasesStore()
    await store.hydrate()

    expect(store.byNewest.map((c) => c.id)).toEqual(['newest', 'middle', 'older'])
  })

  it('cardsForVideo returns only matching video cards, still newest-first', async () => {
    vi.mocked(repo.getAll).mockResolvedValue([
      makeCard('v1-old', { video_id: 'v1', created_at: '2026-01-01T00:00:00.000Z' }),
      makeCard('v2', { video_id: 'v2', created_at: '2026-02-01T00:00:00.000Z' }),
      makeCard('v1-new', { video_id: 'v1', created_at: '2026-03-01T00:00:00.000Z' }),
    ])

    const store = usePhrasesStore()
    await store.hydrate()

    expect(store.cardsForVideo('v1').map((c) => c.id)).toEqual(['v1-new', 'v1-old'])
    expect(store.cardsForVideo('v2').map((c) => c.id)).toEqual(['v2'])
    expect(store.cardsForVideo('none')).toEqual([])
  })

  // ── Card-limit logic (Story 1.7) ─────────────────────────────────────────

  async function hydrateWith(n: number) {
    vi.mocked(repo.getAll).mockResolvedValue(
      Array.from({ length: n }, (_, i) => makeCard(String(i))),
    )
    const store = usePhrasesStore()
    await store.hydrate()
    return store
  }

  it('count/remaining/atLimit reflect the collection below the cap', async () => {
    const store = await hydrateWith(3)
    expect(store.count).toBe(3)
    expect(store.remaining).toBe(FREE_CARD_LIMIT - 3)
    expect(store.atLimit).toBe(false)
  })

  it('remaining clamps at 0 and atLimit is true at the cap', async () => {
    const store = await hydrateWith(FREE_CARD_LIMIT)
    expect(store.count).toBe(FREE_CARD_LIMIT)
    expect(store.remaining).toBe(0)
    expect(store.atLimit).toBe(true)
  })

  it('save() throws CardLimitReachedError at the cap and writes nothing', async () => {
    const store = await hydrateWith(FREE_CARD_LIMIT)

    await expect(store.save(phrase, info, pendingSnapshot)).rejects.toBeInstanceOf(CardLimitReachedError)
    expect(repo.add).not.toHaveBeenCalled()
    expect(store.cards).toHaveLength(FREE_CARD_LIMIT)
  })

  it('save() succeeds at one below the cap (99 → 100 boundary)', async () => {
    vi.mocked(repo.add).mockResolvedValue()
    const store = await hydrateWith(FREE_CARD_LIMIT - 1)

    await store.save(phrase, info, pendingSnapshot)

    expect(repo.add).toHaveBeenCalledOnce()
    expect(store.count).toBe(FREE_CARD_LIMIT)
    expect(store.atLimit).toBe(true)
  })

  it('deleting at the cap re-opens save (100 → 99 → permitted)', async () => {
    vi.mocked(repo.add).mockResolvedValue()
    vi.mocked(repo.remove).mockResolvedValue()
    const store = await hydrateWith(FREE_CARD_LIMIT)

    await store.remove('0')
    expect(store.count).toBe(FREE_CARD_LIMIT - 1)
    expect(store.atLimit).toBe(false)

    await store.save(phrase, info, pendingSnapshot)
    expect(repo.add).toHaveBeenCalledOnce()
    expect(store.count).toBe(FREE_CARD_LIMIT)
  })

  // ── Effective limit wired to the subscription (Story 4.2, AC9) ───────────────
  // Only a pro account is unlimited; anonymous/free/canceled stay capped at 100.

  it('free/anon (isPro=false) stays capped at 100 — atLimit true at the cap', async () => {
    const store = await hydrateWith(FREE_CARD_LIMIT)
    // Default auth store: signed out → isPro false.
    expect(useAuthStore().isPro).toBe(false)
    expect(store.atLimit).toBe(true)
    await expect(store.save(phrase, info, pendingSnapshot)).rejects.toBeInstanceOf(CardLimitReachedError)
  })

  it('pro (isPro=true) is unlimited — atLimit false past 100', async () => {
    const store = await hydrateWith(FREE_CARD_LIMIT)
    useAuthStore().isPro = true
    expect(store.atLimit).toBe(false)
    // remaining stays non-negative (block is hidden for pro, but must not go negative).
    expect(store.remaining).toBeGreaterThanOrEqual(0)
  })

  it('pro (isPro=true) save() succeeds past the free cap and writes the card', async () => {
    vi.mocked(repo.add).mockResolvedValue()
    const store = await hydrateWith(FREE_CARD_LIMIT)
    useAuthStore().isPro = true

    await store.save(phrase, info, pendingSnapshot)

    expect(repo.add).toHaveBeenCalledOnce()
    expect(store.count).toBe(FREE_CARD_LIMIT + 1)
  })
})
