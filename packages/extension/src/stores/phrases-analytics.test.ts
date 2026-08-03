// What the phrases store TELLS THE WORLD a person did — SRS §4.19's `phrase_saved` row,
// and the save/delete half of its `error_occurred` row.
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
// this file can assert it — settled after this file was first written, on the grounds it
// made: raised in a container it would have been provable by nothing, because Vue
// single-file components are not unit-tested in this project (A-08). Four things are
// asserted below, and the criterion needs all four:
//
//   1. Only a save counts. Every path that puts cards into memory without a person
//      pressing Save — hydration, the first sign-in's whole-deck replacement, a deletion,
//      the one-off language back-fill — must stay silent.
//   2. A save that did not happen must FAIL LOUDLY, and must count nothing.
//   3. The count follows the WRITE, not the attempt: nothing while the write is in
//      flight, one once it lands, and still one when only the cloud queue behind it fails
//      — because the card is on disk, which is the whole of the criterion.
//   4. The five properties are exactly the five named, and the two that describe a
//      half-finished state — a translation still on its way, a selection dragged across
//      the caption break — are the ones a happy-path reading gets wrong.
//
// The criterion's other two clauses — "not again when the card later syncs to the cloud"
// and "not once per card during the bulk upload at first sign-in" — cannot be shown from
// here, because neither path touches this store. They are proven at the seams that own
// them, in `lib/sync/cloud-paths-analytics.test.ts`.
//
// `save_failed` and `delete_failed` stay one layer above, in the watch and dashboard
// containers. That is the right place and not a gap being tolerated: the container is
// what decides whether a failure is shown to the person, and it must tell a broken write
// apart from the free limit, which has its own banner and is the product working. What
// this store owes that decision IS provable, and is proven below — the two refusals leave
// by different doors (`CardLimitReachedError` against a plain failure), so the container
// has something to tell them apart BY. What this file asserts about the codes themselves
// is the reverse: that the store never manufactures a reliability event of its own.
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
import * as outbox from '../lib/storage/outbox-repository'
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
/** Saved before the translation came back, but with a native language already chosen —
 *  the ordinary shape whenever the translation service is slow or offline (AC-59, FR15). */
const inFlightSnapshot: TranslationSnapshot = { translation: null, status: 'pending', lang: 'ru' }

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

describe('phrase_saved — once per card that reaches storage (SRS §4.19, `phrase_saved`)', () => {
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

  it('counts the save only once the write has actually LANDED, not while it is in flight', async () => {
    // "Once per card that ACTUALLY REACHES STORAGE" is an ordering claim, and a test that
    // only checks the two finished outcomes cannot see it broken. An implementation that
    // counted alongside the write instead of after it — `void repo.add(…)` then `track(…)`
    // — passes every other test in this file, and then counts every save that a full disk
    // is about to reject. This is the test that pins the order.
    let landTheWrite: () => void = () => {}
    vi.mocked(repo.add).mockReturnValue(
      new Promise<void>((resolve) => {
        landTheWrite = resolve
      }),
    )

    const store = usePhrasesStore()
    const pending = store.save(phrase, info, pendingSnapshot)
    await Promise.resolve()
    await Promise.resolve()
    expect(raised('phrase_saved')).toHaveLength(0)

    landTheWrite()
    await pending
    expect(raised('phrase_saved')).toHaveLength(1)
  })

  it('still counts the save when only the CLOUD queue fails — the card is on disk', async () => {
    // The card reached storage, which is the whole of the criterion. What failed is the
    // queue that will carry it to the cloud later, and that queue fails precisely when a
    // person is offline. Losing the count here would quietly under-report every save made
    // on a train, and the shortfall would look like people saving less rather than like a
    // broken counter. NFR7 says the same thing from the other side: cloud sync is
    // fire-and-forget and must not block the confirmation, so the save must not fail either.
    vi.mocked(outbox.enqueue).mockRejectedValueOnce(new Error('storage full'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const store = await hydrateWith(0)

    await expect(store.save(phrase, info, pendingSnapshot)).resolves.not.toThrow()
    warn.mockRestore()

    expect(repo.add).toHaveBeenCalledOnce()
    expect(raised('phrase_saved')).toHaveLength(1)
  })

  it('counts the words of a selection that spans two caption lines', async () => {
    // Dragging across the caption break is the ordinary way people select a whole
    // sentence here, and what arrives carries a newline and uneven spacing. A count that
    // splits on a single space reads this as four words, and then the one distribution
    // that says whether people save words or sentences is wrong for the commonest case.
    const store = await hydrateWith(0)
    await store.save({ ...phrase, text: '  the sound\nof   the eighties  ' }, info, pendingSnapshot)

    expect(raised('phrase_saved')[0]!.word_count).toBe(5)
  })

  it('a card saved while its translation is still on the way says which language it waits for', async () => {
    // The everyday shape when the translation service is slow or the person is offline
    // (FR15): the card is saved at once with a language but no translation yet. If the
    // language were dropped along with the missing translation, "which languages do people
    // learn into" would count only the people whose network was fast.
    const store = await hydrateWith(0)
    await store.save(phrase, info, inFlightSnapshot)

    const props = raised('phrase_saved')[0]!
    expect(props.had_translation).toBe(false)
    expect(props.translation_lang).toBe('ru')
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
describe('a refused write is loud, not quiet (the ground `phrase_saved` stands on)', () => {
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
describe('a failure that is real, and one that is not (SRS §4.19, `error_occurred`)', () => {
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
