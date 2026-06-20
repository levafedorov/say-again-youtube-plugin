import { storage } from 'wxt/storage'
import { CARDS_SCHEMA_VERSION, type StoredCard } from './card'

// The ONLY module that imports `wxt/storage` for cards — the store and UI go
// through this repository (DD §4.5 repository abstraction), so the backend can
// change (→ cloud cache in Epic 3) without touching the store or UI.
//
// WXT's `version` + `migrations` IS the schema-versioning mechanism A-12 /
// DD §4.5 call for: the version is persisted as item metadata and the migration
// chain runs lazily on first access (i.e. inside getValue), so any pending
// migration runs before the Pinia store ever reads the data (migrate-before-read).
const cardsItem = storage.defineItem<StoredCard[]>('local:cards', {
  fallback: [],
  version: CARDS_SCHEMA_VERSION, // 1 — baseline; no migrations yet
  migrations: {
    // v1 is the initial shape — no migration steps yet.
    // Future shape changes add: 2: (old: StoredCardV1[]) => StoredCardV2[], etc.
  },
})

export function getAll(): Promise<StoredCard[]> {
  return cardsItem.getValue()
}

export async function add(card: StoredCard): Promise<void> {
  // Prepend (newest-first) so reverse-chronological order (Story 1.5) is the
  // natural read order. No 100-card limit here — that pre-check is Story 1.7.
  const cards = await cardsItem.getValue()
  await cardsItem.setValue([card, ...cards])
}

export async function remove(id: string): Promise<void> {
  // Read-modify-write, same shape as add. Removing an absent id is a no-op
  // (filter leaves the array unchanged) — idempotent, matching the DD §4.7
  // "delete already-absent = success" intent (relevant for the Epic 3 outbox).
  const cards = await cardsItem.getValue()
  await cardsItem.setValue(cards.filter((c) => c.id !== id))
}
