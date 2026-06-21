import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { SelectedPhrase } from '../lib/capture/use-subtitle-capture'
import type { VideoInfo } from '../lib/adapters/video-player-adapter'
import { buildCard, type StoredCard } from '../lib/storage/card'
import * as repo from '../lib/storage/cards-repository'

// Single source of truth for the anonymous/free-tier cap (FR23, CON-08,
// SRS §4.5). Lives in the store — not the repository (cards-repository.ts:27
// defers the pre-check here) and not card.ts (the pure record shape) — so the
// store stays the one chokepoint that owns count logic.
//
// Forward-compat (Story 4.2, do NOT implement now): the cap becomes
// subscription-derived — a subscribed user gets *unlimited* storage (FR23,
// DD §4.4). When the Auth store lands, `atLimit`/`remaining` will additionally
// consult `auth.subscriptionStatus` (active ⇒ never at limit, counter hidden).
// For this story there is no Auth store and no subscription: everyone is the
// anonymous free tier, so the constant 100 is the whole rule.
export const FREE_CARD_LIMIT = 100

// Typed error so callers can tell a blocked-by-limit save from a generic write
// failure. There is no existing error-class pattern in the extension (the
// adapter uses boolean typed-failures), but `save()` returns Promise<void> and
// is already awaited inside a try/catch, so a typed throw is the lowest-friction
// "blocked" signal without changing the call shape.
export class CardLimitReachedError extends Error {
  constructor() {
    super('Card limit reached')
    this.name = 'CardLimitReachedError'
  }
}

// Phrases store (DD §4.4): holds the cards in memory and reads/writes through
// the storage repository — the UI never touches `wxt/storage` directly.
export const usePhrasesStore = defineStore('phrases', () => {
  const cards = ref<StoredCard[]>([])

  // Reverse-chronological display order (Story 1.5 AC 3). `created_at` is ISO
  // 8601 UTC, so a lexicographic compare sorts by time without Date parsing.
  // This getter — not the stored insertion order — is the source of truth for
  // display order, so the list is correct regardless of how getAll() returns.
  const byNewest = computed(() =>
    [...cards.value].sort((a, b) => b.created_at.localeCompare(a.created_at)),
  )

  // Current-video filter (Story 1.5 AC 7). The current video id is supplied by
  // the caller (the sidebar reads it from the adapter) so the store stays
  // platform-agnostic and never touches the DOM. Preserves byNewest order.
  function cardsForVideo(videoId: string) {
    return byNewest.value.filter((c) => c.video_id === videoId)
  }

  // Count getters off the same `cards` ref that drives byNewest/visibleCards, so
  // the counter and limit notice re-render immediately on every save/remove with
  // no extra wiring (AC 1, 2, 5). `>=` (not `===`) also treats a defensively
  // over-100 collection as at-limit; `Math.max(0, …)` keeps remaining ≥ 0.
  const count = computed(() => cards.value.length)
  const remaining = computed(() => Math.max(0, FREE_CARD_LIMIT - cards.value.length))
  const atLimit = computed(() => cards.value.length >= FREE_CARD_LIMIT)

  // Called once on mount (AC 4). Re-runs per /watch SPA navigation since the
  // Vue app re-mounts per video — intended.
  async function hydrate() {
    cards.value = await repo.getAll()
  }

  // Builds the card, persists it, then reflects it in memory. The repository
  // write is awaited before returning so the caller's confirmation can be gated
  // on the completed write (AC 1 / NFR7) — never shown optimistically.
  async function save(phrase: SelectedPhrase, info: VideoInfo) {
    // AC-3 client-side pre-check, before any write attempt: bail before
    // buildCard and before repo.add so nothing reaches chrome.storage.local when
    // blocked. The store is the chokepoint, so this guards every caller (the
    // phrase card today, the future SyncEngine path too).
    if (cards.value.length >= FREE_CARD_LIMIT) throw new CardLimitReachedError()
    const card = buildCard(phrase, info, new Date())
    await repo.add(card)
    cards.value = [card, ...cards.value]
  }

  // Permanent delete (Story 1.5 AC 6). Await the persisted write before
  // mutating in-memory state so the UI never shows a delete that didn't land.
  async function remove(id: string) {
    await repo.remove(id)
    cards.value = cards.value.filter((c) => c.id !== id)
  }

  return { cards, byNewest, cardsForVideo, count, remaining, atLimit, hydrate, save, remove }
})
