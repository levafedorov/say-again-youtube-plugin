import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { SelectedPhrase } from '../lib/capture/use-subtitle-capture'
import type { VideoInfo } from '../lib/adapters/video-player-adapter'
import { buildCard, type StoredCard, type TranslationSnapshot } from '../lib/storage/card'
import * as repo from '../lib/storage/cards-repository'
import * as outbox from '../lib/storage/outbox-repository'
import { useAuthStore } from './auth'

export const FREE_CARD_LIMIT = 100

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

  // Set by the worker's cards/limit-reached push (AC6/AC14) when the cloud POST
  // /cards is rejected by the server's free/anon backstop while the local count is
  // still under the effective limit (e.g. cross-device). Surfaces a non-blocking
  // "cloud save blocked — upgrade to sync" notice; the local card is kept.
  const cloudLimitReached = ref(false)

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
  async function save(phrase: SelectedPhrase, info: VideoInfo, snapshot: TranslationSnapshot) {
    if (cards.value.length >= effectiveLimit.value) throw new CardLimitReachedError()
    const card = buildCard(phrase, info, new Date(), snapshot)
    await repo.add(card)
    // Fire-and-forget outbox enqueue (T-26: local write first, cloud sync after).
    // coalescing happens inside outbox.enqueue — no need to check here.
    outbox.enqueue({ kind: 'create', card }).catch(() => {})
    // storage.watch in App.vue may have already prepended the card; only update
    // if it hasn't (prevents the duplicate that arises when the watch fires
    // before this line in the same tick).
    if (!cards.value.some((c) => c.id === card.id)) {
      cards.value = [card, ...cards.value]
    }
  }

  async function remove(id: string) {
    await repo.remove(id)
    // Fire-and-forget outbox enqueue for the delete op.
    outbox.enqueue({ kind: 'delete', id }).catch(() => {})
    cards.value = cards.value.filter((c) => c.id !== id)
  }

  // Called by the cards-repository watch subscription in App.vue so the sidebar
  // updates in real time when the background worker fills in a pending translation
  // (AC 3, AC 6). Direct assignment — byNewest re-sorts reactively.
  function setCards(newCards: StoredCard[]) {
    cards.value = newCards
  }

  // Set/clear the cloud-limit-reached notice (AC6/AC14). Set by the worker push;
  // cleared once the account becomes pro (the whole block is gated on !isPro anyway).
  function setCloudLimitReached(value: boolean) {
    cloudLimitReached.value = value
  }

  return {
    cards,
    byNewest,
    cardsForVideo,
    count,
    remaining,
    atLimit,
    cloudLimitReached,
    hydrate,
    save,
    remove,
    setCards,
    setCloudLimitReached,
  }
})
