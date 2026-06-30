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

// Serialize every write through one promise chain so concurrent read-modify-
// writes can't clobber each other (rapid add/remove, or operations from a
// re-mounted store after SPA navigation). This module lives for the whole page
// session — only the Vue app + Pinia re-mount per `/watch` navigation — so the
// chain spans navigations. `getAll()` awaits it, so a fresh `hydrate()` reads
// the disk only AFTER any in-flight write has landed: this closes the Story 1.7
// review's deferred `hydrate`-vs-save race (a just-saved card could be dropped
// when a new mount's read resolved against the pre-write snapshot). See T-29.
let writeChain: Promise<unknown> = Promise.resolve()

function enqueue(op: () => Promise<void>): Promise<void> {
  // Run `op` after the current tail settles (success or failure), then keep the
  // chain alive with a swallowed copy so one failed write can't wedge the queue.
  const run = writeChain.then(op, op)
  writeChain = run.catch(() => {})
  return run
}

export async function getAll(): Promise<StoredCard[]> {
  await writeChain.catch(() => {})
  return cardsItem.getValue()
}

export function add(card: StoredCard): Promise<void> {
  // Prepend (newest-first) so reverse-chronological order (Story 1.5) is the
  // natural read order. No 100-card limit here — that pre-check is Story 1.7.
  return enqueue(async () => {
    const cards = await cardsItem.getValue()
    await cardsItem.setValue([card, ...cards])
  })
}

export function remove(id: string): Promise<void> {
  // Read-modify-write, same shape as add. Removing an absent id is a no-op
  // (filter leaves the array unchanged) — idempotent, matching the DD §4.7
  // "delete already-absent = success" intent (relevant for the Epic 3 outbox).
  return enqueue(async () => {
    const cards = await cardsItem.getValue()
    await cardsItem.setValue(cards.filter((c) => c.id !== id))
  })
}

// Targeted patch through the same write-chain as add/remove. The fresh read
// inside the enqueued op shrinks the cross-context race window to a few ms
// (vs the entire network round-trip if we wrote back a pre-fetch snapshot) — T-33.
// Patching an absent id is a no-op: card was deleted while the network call ran.
export function update(id: string, patch: Partial<StoredCard>): Promise<void> {
  return enqueue(async () => {
    const cards = await cardsItem.getValue()
    await cardsItem.setValue(cards.map((c) => (c.id === id ? { ...c, ...patch } : c)))
  })
}

// Replaces the entire card list (used by SyncEngine hydration in the worker,
// AC7). The existing cards-repository.watch in App.vue picks up the change.
export function setAll(cards: StoredCard[]): Promise<void> {
  return enqueue(() => cardsItem.setValue(cards))
}

// Wraps the defined item's .watch so callers never import wxt/storage directly
// (DD §4.5). Returns an unwatch function — call it on teardown (AC 3, AC 6).
export function watch(cb: (cards: StoredCard[]) => void): () => void {
  return cardsItem.watch((newVal) => cb(newVal ?? []))
}
