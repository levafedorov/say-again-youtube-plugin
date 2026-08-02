// What the phrases store TELLS THE WORLD a person did — AC A2.2, and the save/delete
// half of AC A2.9.
//
// Written from the acceptance criteria and the published seam only; the instrumentation
// itself was never read.
//
// `phrase_saved` is the number the whole feature is judged on, so the criterion is
// narrow on purpose: **once per card that actually reaches storage**. Not once per
// attempt, not when the free limit refuses the save, and not once per card when the
// first sign-in uploads a whole deck at once. Each of those is a way to make the number
// look healthy while measuring something else.
//
// WHERE THIS FILE STOPS. `phrase_saved` is raised HERE, in the store, precisely so that
// this file can assert it — that was settled after this file was first written, on the
// grounds it made: raised in a container it would have been provable by nothing, because
// Vue single-file components are not unit-tested in this project (A-08). So the positive
// half of AC A2.2 is asserted below, alongside the two halves that were already here:
//
//   1. Only a save counts. Every path that puts cards into memory without a person
//      pressing Save — hydration, the first sign-in's whole-deck replacement, a
//      deletion — must stay silent, and they are exercised here.
//   2. A save that did not happen must FAIL LOUDLY, and must count nothing.
//
// `save_failed` and `delete_failed` are still raised one layer above, in the watch and
// dashboard containers, and are still provable nowhere: they are error codes rather than
// the funnel, and moving them down would make the stores answer for what a container
// chose to show the person. What this file asserts about them is the reverse — that the
// store never manufactures a reliability event of its own.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { EVENT_PROPS } from '@say-again/shared'
import type { StoredCard, TranslationSnapshot } from '../lib/storage/card'
import type { SelectedPhrase } from '../lib/capture/use-subtitle-capture'
import type { VideoInfo } from '../lib/adapters/video-player-adapter'

vi.mock('../lib/storage/cards-repository', () => ({
  getAll: vi.fn(async () => [] as StoredCard[]),
  add: vi.fn(async () => {}),
  remove: vi.fn(async () => {}),
  stampLanguageOnPending: vi.fn(async () => [] as StoredCard[]),
}))

vi.mock('../lib/storage/outbox-repository', () => ({
  enqueue: vi.fn(async () => {}),
}))

// The analytics seam (DD-32), mocked for the reason the two above are plus one: the real
// module pulls in `wxt/storage`, whose `defineItem` fires a floating read at module scope
// under this `node` environment.
vi.mock('../lib/analytics/track', () => ({ track: vi.fn(), trackError: vi.fn() }))

import * as repo from '../lib/storage/cards-repository'
import { track, trackError } from '../lib/analytics/track'
import { usePhrasesStore, FREE_CARD_LIMIT, CardLimitReachedError } from './phrases'
import { setActivePinia, createPinia } from 'pinia'

const phrase: SelectedPhrase = { text: 'the sound of the eighties', timestamp: 5, x: 0, y: 0 }
const info: VideoInfo = {
  platform: 'youtube',
  videoId: 'vid1',
  videoTitle: 'A title nobody may ever see',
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

function raised(name: string): Record<string, unknown>[] {
  return vi
    .mocked(track)
    .mock.calls.filter((call) => call[0] === name)
    .map((call) => (call[1] ?? {}) as Record<string, unknown>)
}

async function hydrateWith(n: number) {
  vi.mocked(repo.getAll).mockResolvedValue(
    Array.from({ length: n }, (_, i) => makeCard(String(i))),
  )
  const store = usePhrasesStore()
  await store.hydrate()
  vi.mocked(track).mockClear() // hydration is not a save; clear so counts are about saves
  return store
}

describe('phrase_saved — once per card that reaches storage (AC A2.2)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    vi.mocked(repo.getAll).mockResolvedValue([])
    vi.mocked(repo.add).mockResolvedValue()
    vi.mocked(repo.remove).mockResolvedValue()
  })

  it('counts nothing when the write itself fails — a save that did not happen is not a save', async () => {
    vi.mocked(repo.add).mockRejectedValueOnce(new Error('storage full'))
    const store = usePhrasesStore()
    await store.save(phrase, info, pendingSnapshot).catch(() => {})
    expect(raised('phrase_saved')).toHaveLength(0)
  })

  it('counts nothing when the free limit refuses the save', async () => {
    // The person pressed Save and got a wall, not a card. Counting it would make the
    // limit invisible in exactly the data meant to reveal it.
    const store = await hydrateWith(FREE_CARD_LIMIT)
    await expect(store.save(phrase, info, pendingSnapshot)).rejects.toBeInstanceOf(
      CardLimitReachedError,
    )
    expect(raised('phrase_saved')).toHaveLength(0)
    expect(repo.add).not.toHaveBeenCalled()
  })

  it('counts nothing when a deck is loaded from storage at start-up', async () => {
    vi.mocked(repo.getAll).mockResolvedValue([makeCard('a'), makeCard('b'), makeCard('c')])
    const store = usePhrasesStore()
    await store.hydrate()
    expect(raised('phrase_saved')).toHaveLength(0)
  })

  it('counts nothing when the first sign-in replaces the deck with the cloud copy', async () => {
    // The bulk upload/merge lands a whole collection at once. If each card counted as a
    // save, one sign-in would look like a person saving twenty phrases in a second.
    const store = await hydrateWith(0)
    store.setCards(Array.from({ length: 20 }, (_, i) => makeCard(`cloud-${i}`)))
    expect(raised('phrase_saved')).toHaveLength(0)
  })

  it('counts nothing when a card is deleted', async () => {
    const store = await hydrateWith(2)
    await store.remove('0')
    expect(raised('phrase_saved')).toHaveLength(0)
  })

  it('counts exactly one save when one card reaches storage', async () => {
    const store = await hydrateWith(0)
    await store.save(phrase, info, doneSnapshot, 7.5)
    expect(raised('phrase_saved')).toHaveLength(1)
  })

  it('counts a second save once more, never twice', async () => {
    const store = await hydrateWith(0)
    await store.save(phrase, info, pendingSnapshot)
    await store.save({ ...phrase, text: 'another phrase' }, info, pendingSnapshot)
    expect(raised('phrase_saved')).toHaveLength(2)
  })

  it('carries a word COUNT and never the phrase, the translation or the video', async () => {
    // AC-102's half of this event: the allowlist has no key that could hold any of them,
    // but the call site must not be reaching for one either.
    const store = await hydrateWith(0)
    await store.save(phrase, info, doneSnapshot, 7.5)

    const props = raised('phrase_saved')[0]!
    expect(props.word_count).toBe(5) // 'the sound of the eighties'
    const sent = JSON.stringify(props)
    expect(sent).not.toContain(phrase.text)
    expect(sent).not.toContain('привет')
    expect(sent).not.toContain(info.videoTitle)
    expect(sent).not.toContain(info.videoUrl)
    expect(sent).not.toContain(info.videoId)
  })

  it('says whether a translation was there, in which language, and how the deck grew', async () => {
    const store = await hydrateWith(3)
    await store.save(phrase, info, doneSnapshot, 7.5)

    expect(raised('phrase_saved')[0]).toEqual({
      word_count: 5,
      had_translation: true,
      translation_lang: 'ru',
      precise_timing: true,
      deck_size_after: 4,
    })
  })

  it('a card saved with no translation and no per-word timing says exactly that', async () => {
    const store = await hydrateWith(0)
    await store.save(phrase, info, pendingSnapshot)

    expect(raised('phrase_saved')[0]).toEqual({
      word_count: 5,
      had_translation: false,
      // No native language was set — `null` is the honest encoding, not an omission.
      translation_lang: null,
      precise_timing: false,
      deck_size_after: 1,
    })
  })

  it('carries only the five properties the criterion names', async () => {
    const store = await hydrateWith(0)
    await store.save(phrase, info, doneSnapshot, 7.5)

    const props = raised('phrase_saved')[0]!
    expect(Object.keys(props).sort()).toEqual([...EVENT_PROPS.phrase_saved].sort())
  })

  it('adopting a language onto old cards is not a save', async () => {
    // AC-67 stamps a language onto cards saved before one was chosen. They were saved
    // long ago; counting them again would make choosing a language look like a burst of
    // saving, and it happens exactly once per person, at the start.
    vi.mocked(repo.stampLanguageOnPending).mockResolvedValueOnce([makeCard('old')])
    const store = await hydrateWith(1)
    await store.adoptLanguageForNolangCards('ru')

    expect(raised('phrase_saved')).toHaveLength(0)
  })
})

// The precondition the container-level count rests on: a save or a delete that did not
// happen must reject, so the container never counts a card that is not on disk.
describe('a refused write is loud, not quiet (the ground AC A2.2 stands on)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    vi.mocked(repo.getAll).mockResolvedValue([])
    vi.mocked(repo.add).mockResolvedValue()
    vi.mocked(repo.remove).mockResolvedValue()
  })

  it('a broken storage write makes save() reject rather than resolve', async () => {
    vi.mocked(repo.add).mockRejectedValueOnce(new Error('QuotaExceededError'))
    const store = usePhrasesStore()
    await expect(store.save(phrase, info, pendingSnapshot)).rejects.toThrow()
    expect(store.cards).toHaveLength(0)
  })

  it('the free limit makes save() reject with its own named refusal', async () => {
    const store = await hydrateWith(FREE_CARD_LIMIT)
    await expect(store.save(phrase, info, pendingSnapshot)).rejects.toBeInstanceOf(
      CardLimitReachedError,
    )
  })

  it('a broken delete makes remove() reject and leaves the card where it was', async () => {
    const store = await hydrateWith(2)
    vi.mocked(repo.remove).mockRejectedValueOnce(new Error('storage gone'))
    await expect(store.remove('0')).rejects.toThrow()
    expect(store.cards.map((c) => c.id)).toContain('0')
  })
})

// `save_failed` and `delete_failed` are raised by the containers, alongside the count —
// so what is left to assert here is the reverse: that the store never manufactures a
// reliability event of its own, and never reports the product working as designed.
describe('a failure that is real, and one that is not (AC A2.9)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    vi.mocked(repo.getAll).mockResolvedValue([])
    vi.mocked(repo.add).mockResolvedValue()
    vi.mocked(repo.remove).mockResolvedValue()
  })

  it('never reports a failure through the unbounded door', async () => {
    // `error_occurred` has a per-code budget that lives behind `trackError`; a call site
    // reaching for `track('error_occurred', …)` escapes it, and one repeating storage
    // fault then fills a 200-slot queue with copies of itself, evicting everything else.
    vi.mocked(repo.add).mockRejectedValueOnce(new Error('QuotaExceededError: card 7f3a'))
    const store = usePhrasesStore()
    await store.save(phrase, info, pendingSnapshot).catch(() => {})

    expect(raised('error_occurred')).toHaveLength(0)
  })

  it('never lets the storage error’s own text out, whichever door is used', async () => {
    vi.mocked(repo.add).mockRejectedValueOnce(new Error('QuotaExceededError: card 7f3a'))
    const store = usePhrasesStore()
    await store.save(phrase, info, pendingSnapshot).catch(() => {})

    const sent =
      JSON.stringify(vi.mocked(track).mock.calls) + JSON.stringify(vi.mocked(trackError).mock.calls)
    expect(sent).not.toContain('QuotaExceededError')
    expect(sent).not.toContain('7f3a')
  })

  it('does not report a reliability failure when the free limit does its job', async () => {
    // Hitting the cap is the product working as designed. If it counted as a failure,
    // `save_failed` would be dominated by expected behaviour and stop meaning anything.
    const store = await hydrateWith(FREE_CARD_LIMIT)
    await store.save(phrase, info, pendingSnapshot).catch(() => {})

    expect(vi.mocked(trackError)).not.toHaveBeenCalled()
    expect(raised('error_occurred')).toHaveLength(0)
  })

  it('reports nothing at all when a save and a delete both succeed', async () => {
    const store = await hydrateWith(1)
    await store.save(phrase, info, pendingSnapshot)
    await store.remove('0')

    expect(vi.mocked(trackError)).not.toHaveBeenCalled()
    expect(raised('error_occurred')).toHaveLength(0)
  })
})
