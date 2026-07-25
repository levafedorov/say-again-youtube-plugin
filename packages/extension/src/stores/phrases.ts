import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { SelectedPhrase } from '../lib/capture/use-subtitle-capture'
import type { VideoInfo } from '../lib/adapters/video-player-adapter'
import { buildCard, type StoredCard, type TranslationSnapshot } from '../lib/storage/card'
import * as repo from '../lib/storage/cards-repository'
import * as outbox from '../lib/storage/outbox-repository'
import { useAuthStore } from './auth'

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
    outbox
      .enqueue({ kind: 'create', card })
      .catch((err) => console.warn('[SayAgain] outbox enqueue (create) failed', err))
    // storage.watch in App.vue may have already prepended the card; only update
    // if it hasn't (prevents the duplicate that arises when the watch fires
    // before this line in the same tick).
    if (!cards.value.some((c) => c.id === card.id)) {
      cards.value = [card, ...cards.value]
    }
  }

  async function remove(id: string) {
    await repo.remove(id)
    // Fire-and-forget outbox enqueue for the delete op. Log a failure rather than
    // swallow it — the local delete already happened; only the cloud sync is at risk.
    outbox
      .enqueue({ kind: 'delete', id })
      .catch((err) => console.warn('[SayAgain] outbox enqueue (delete) failed', err))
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
      outbox
        .enqueue({ kind: 'create', card })
        .catch((err) => console.warn('[SayAgain] outbox enqueue (adopt-language) failed', err))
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
