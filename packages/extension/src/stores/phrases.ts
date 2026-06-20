import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { SelectedPhrase } from '../lib/capture/use-subtitle-capture'
import type { VideoInfo } from '../lib/adapters/video-player-adapter'
import { buildCard, type StoredCard } from '../lib/storage/card'
import * as repo from '../lib/storage/cards-repository'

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

  // Called once on mount (AC 4). Re-runs per /watch SPA navigation since the
  // Vue app re-mounts per video — intended.
  async function hydrate() {
    cards.value = await repo.getAll()
  }

  // Builds the card, persists it, then reflects it in memory. The repository
  // write is awaited before returning so the caller's confirmation can be gated
  // on the completed write (AC 1 / NFR7) — never shown optimistically.
  async function save(phrase: SelectedPhrase, info: VideoInfo) {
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

  return { cards, byNewest, cardsForVideo, hydrate, save, remove }
})
