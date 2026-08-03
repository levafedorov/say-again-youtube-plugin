import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { SelectedPhrase } from '../lib/capture/use-subtitle-capture'
import type { VideoInfo } from '../lib/adapters/video-player-adapter'
import { buildCard, type StoredCard, type TranslationSnapshot } from '../lib/storage/card'
import * as repo from '../lib/storage/cards-repository'
import * as outbox from '../lib/storage/outbox-repository'
import { useAuthStore } from './auth'
import { track, trackError } from '../lib/analytics/track'
import { wordCount } from '../lib/capture/word-count'

// The free/anon card limit lives in the shared package (ONE source across backend +
// extension). Re-exported here so existing importers (e.g. Sidebar.vue) keep working.
import { FREE_CARD_LIMIT } from '@say-again/shared'
export { FREE_CARD_LIMIT }

export class CardLimitReachedError extends Error {
  constructor() {
    super('Card limit reached')
    this.name = 'CardLimitReachedError'
  }
}

export const usePhrasesStore = defineStore('phrases', () => {
  const cards = ref<StoredCard[]>([])
  const authStore = useAuthStore()

  // Effective card limit wired to the subscription (Story 4.2, AC9 — the T-46
  // deferred hook). ONLY a pro account is unlimited; anonymous, free, and canceled
  // accounts stay capped at 100. Keyed off authStore.isPro (signedIn && active) —
  // NOT authStore.cardLimit, because an anonymous user has cardLimit=null yet must
  // remain capped. This one value drives count/remaining/atLimit AND the save()
  // pre-check, so the limit lives in exactly one place.
  const effectiveLimit = computed(() => (authStore.isPro ? Infinity : FREE_CARD_LIMIT))

  const byNewest = computed(() =>
    [...cards.value].sort((a, b) => b.created_at.localeCompare(a.created_at)),
  )

  function cardsForVideo(videoId: string) {
    return byNewest.value.filter((c) => c.video_id === videoId)
  }

  const count = computed(() => cards.value.length)
  const remaining = computed(() => Math.max(0, effectiveLimit.value - cards.value.length))
  const atLimit = computed(() => cards.value.length >= effectiveLimit.value)

  async function hydrate() {
    cards.value = await repo.getAll()
  }

  // `snapshot` carries the translation state at save time (AC 3 + 4). Save never
  // awaits an in-flight translation request — it reads the current snapshot and
  // persists whatever is there; a still-loading translation becomes `pending`.
  // `phraseEndSeconds` is the phrase's spoken end when per-word timing placed it at
  // capture; it travels with the card so review can play the saved PHRASE rather than the
  // caption line around it (T-66). Null when the timing could not place it.
  async function save(
    phrase: SelectedPhrase,
    info: VideoInfo,
    snapshot: TranslationSnapshot,
    phraseEndSeconds: number | null = null,
  ) {
    if (cards.value.length >= effectiveLimit.value) throw new CardLimitReachedError()
    const card = buildCard(phrase, info, new Date(), snapshot, phraseEndSeconds)
    await repo.add(card)
    // Fire-and-forget outbox enqueue (T-26: local write first, cloud sync after).
    // coalescing happens inside outbox.enqueue — no need to check here. A failure here
    // means the card may not reach the cloud; log it (the card is safe locally, and the
    // next sync pass re-derives the outbox from storage) instead of swallowing silently.
    outbox.enqueue({ kind: 'create', card }).catch((err) => {
      console.warn('[SayAgain] outbox enqueue (create) failed', err)
      // SRS §4.19 (`error_occurred`). The card is safe on this machine and the person is told nothing is
      // wrong — correctly, because from where they sit nothing is. What has failed
      // silently is the card ever reaching their other devices, and only a count can
      // tell us it is happening. Deliberately NOT where `phrase_saved` is raised: this
      // callback runs later, may not run at all, and describes the cloud rather than
      // the save.
      trackError('outbox_enqueue_failed')
    })
    // storage.watch in App.vue may have already prepended the card; only update
    // if it hasn't (prevents the duplicate that arises when the watch fires
    // before this line in the same tick).
    if (!cards.value.some((c) => c.id === card.id)) {
      cards.value = [card, ...cards.value]
    }
    // SRS §4.19 (`phrase_saved`) — ONE event per card that actually reaches storage, raised HERE rather
    // than by the container that called us.
    //
    // The `await repo.add(card)` above is what decides, and it is the only thing that
    // could: it either threw — the free limit refused, or the write broke, and nothing
    // is counted — or the card is on disk. Nothing between here and there can fire
    // twice, and no caller can forget.
    //
    // WHY THE STORE AND NOT THE CONTAINER. Raised in `App.vue` this was provable by
    // nothing: Vue single-file components are not unit-tested in this project (A-08), so
    // the one number the whole feature is judged on had no test at any layer, and an
    // edit to the container could have doubled it or lost it in silence. That is not a
    // hypothetical — the double `phrase_selected` found during this item was exactly
    // that failure, and it took a full e2e run to see. Here it is a property of the
    // module instead of the discipline of its callers.
    //
    // The three things the criterion excludes hold by construction from this line:
    // not once per attempt, because a second press cannot reach a second `repo.add`;
    // not again when the card later syncs, because the outbox and the sync engine raise
    // nothing; and not once per card during the first sign-in's bulk upload, because
    // that lands through the worker's merge service and `setCards`, neither of which
    // passes through here.
    //
    // Read AFTER the de-duplicating insert above so `deck_size_after` is the size the
    // person now has, whether the storage watch got here first or we did.
    track('phrase_saved', {
      word_count: wordCount(card.phrase_text),
      had_translation: card.translation !== null,
      // The language, never the translated text. `null` when no native language was set
      // — the honest encoding of a card saved without one (AC-66/AC-67).
      translation_lang: card.translation_lang,
      // Whether per-word timing placed the phrase's spoken END. That is what lets a
      // replay cut to the phrase instead of the caption line around it, here and in
      // review (T-66), so it is a difference the person actually hears.
      precise_timing: card.phrase_end_seconds != null,
      deck_size_after: cards.value.length,
    })
  }

  async function remove(id: string) {
    await repo.remove(id)
    // Fire-and-forget outbox enqueue for the delete op. Log a failure rather than
    // swallow it — the local delete already happened; only the cloud sync is at risk.
    outbox.enqueue({ kind: 'delete', id }).catch((err) => {
      console.warn('[SayAgain] outbox enqueue (delete) failed', err)
      // The delete has happened here and will not travel. Worse than the create above
      // from the person's side: the card comes BACK on the next hydration from the
      // cloud, and they delete it again.
      trackError('outbox_enqueue_failed')
    })
    cards.value = cards.value.filter((c) => c.id !== id)
  }

  // Called by the cards-repository watch subscription in App.vue so the sidebar
  // updates in real time when the background worker fills in a pending translation
  // (AC 3, AC 6). Direct assignment — byNewest re-sorts reactively.
  function setCards(newCards: StoredCard[]) {
    cards.value = newCards
  }

  // Story 6.3 (AC-67): a card saved before any language was set is stored with
  // translation_lang=null and shows "Set language to translate". The moment a
  // language IS chosen, adopt it on those cards so they translate. The repository does
  // one batched write (its watch pushes the update back via setCards, flipping the
  // panel from "Set language to translate" to "Translating…"); the background retry
  // then fills the text. We ALSO enqueue a `create` outbox op per stamped card (same as
  // save(), unconditionally — the outbox only actually flushes to the cloud once signed
  // in, and for an anonymous user these ops coalesce/ride along exactly like anon saves,
  // so it is harmless). For a registered user this is what carries the language to the
  // cloud — otherwise the next hydration (cardsRepo.setAll(cloudCards)) would overwrite
  // the local stamp with the still-null cloud row and the card would be stuck forever.
  // Idempotent — a no-op once every card has a language, so App.vue can call it freely
  // on language change.
  async function adoptLanguageForNolangCards(lang: string): Promise<void> {
    const stamped = await repo.stampLanguageOnPending(lang)
    for (const card of stamped) {
      // Fire-and-forget, coalesced in the outbox (replaces any pending create(null)).
      outbox.enqueue({ kind: 'create', card }).catch((err) => {
        console.warn('[SayAgain] outbox enqueue (adopt-language) failed', err)
        // Same silent failure, and this one strands the card for good: the next
        // hydration overwrites the local language stamp with the still-null cloud row,
        // so the card sits on "Set language to translate" forever. NO `phrase_saved`
        // here — these cards were saved long ago and are only being stamped.
        trackError('outbox_enqueue_failed')
      })
    }
  }

  return {
    cards,
    byNewest,
    cardsForVideo,
    count,
    remaining,
    atLimit,
    hydrate,
    save,
    remove,
    setCards,
    adoptLanguageForNolangCards,
  }
})
