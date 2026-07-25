import { storage } from 'wxt/storage'
import { withSrsDefaults, type Card } from '@say-again/shared'
import { CARDS_SCHEMA_VERSION, type StoredCard } from './card'
import { mergeSrsState } from '../sync/hydration-merge'

// The ONLY module that imports `wxt/storage` for cards — the store and UI go
// through this repository (DD §4.5 repository abstraction), so the backend can
// change (→ cloud cache in Epic 3) without touching the store or UI.
//
// WXT's `version` + `migrations` IS the schema-versioning mechanism A-12 /
// DD §4.5 call for: the version is persisted as item metadata and the migration
// chain runs lazily on first access (i.e. inside getValue), so any pending
// migration runs before the Pinia store ever reads the data (migrate-before-read).
/** The v1 card shape: everything except the five srs_* fields (Epic 12, DD-24). */
type StoredCardV1 = Omit<
  StoredCard,
  | 'srs_due_at'
  | 'srs_interval_days'
  | 'srs_ease'
  | 'srs_reps'
  | 'srs_reviewed_at'
  | 'phrase_end_seconds'
>

/** The v2 card shape: v1 + the srs_* fields, but no stored phrase end yet. */
type StoredCardV2 = Omit<StoredCard, 'phrase_end_seconds'>

/**
 * v1 → v2 (Epic 12, DD-24): add the spaced-repetition state. Purely additive — no
 * field is dropped or rewritten — and idempotent, so a card that somehow already
 * carries the fields keeps its own values. `srs_due_at` comes from the card's own
 * `created_at`, which puts an existing collection into the review queue in the order
 * it was built rather than making every card due at one instant.
 *
 * Exported because the unit tests replace `defineItem` wholesale and would otherwise
 * never run the migration chain at all.
 */
export function migrateCardsV1ToV2(cards: StoredCardV1[] | null | undefined): StoredCardV2[] {
  return (cards ?? []).map((card) => withSrsDefaults(card as Card))
}

/**
 * v2 -> v3 (Epic 12 follow-up): carry the phrase's spoken end on the card, so review plays
 * the saved PHRASE and not the caption line around it. Additive: a card captured before
 * this field simply has no end, and the review player falls back to the shared span (T-66).
 * There is nothing to derive here - the end was only ever knowable at capture time.
 */
export function migrateCardsV2ToV3(cards: StoredCardV2[] | null | undefined): StoredCard[] {
  return (cards ?? []).map((card) => ({ phrase_end_seconds: null, ...card }))
}

const cardsItem = storage.defineItem<StoredCard[]>('local:cards', {
  fallback: [],
  version: CARDS_SCHEMA_VERSION, // 3 - srs_* (v2) + phrase_end_seconds (v3)
  migrations: {
    2: migrateCardsV1ToV2,
    3: migrateCardsV2ToV3,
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

function enqueue<T>(op: () => Promise<T>): Promise<T> {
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

// Hydration write (Epic 12, DD-26). Replaces the blind setAll(cloud) the SyncEngine
// used to do: membership and every non-SRS field still come from the cloud (so
// align-on-403 and cloud deletions behave exactly as before), but a card whose LOCAL
// rating is newer keeps its local schedule — otherwise a rating given while the
// outbox was draining would be silently rolled back by the very next hydrate.
//
// The read-merge-write happens INSIDE one enqueued op, like stampLanguageOnPending:
// a getAll() + setAll() pair would leave a window in which a concurrent recordReview
// update lands and is then overwritten.
export function mergeFromCloud(cloud: StoredCard[]): Promise<void> {
  return enqueue(async () => {
    const local = await cardsItem.getValue()
    await cardsItem.setValue(mergeSrsState(local, cloud))
  })
}

// Story 6.3 (AC-67): stamp a just-chosen language onto every card saved before any
// language was set (translation_lang=null, still pending) — in ONE read-modify-write
// through the same chain, so it's a single storage event even for many cards (no
// per-card watch storm racing concurrent add/delete). Status stays pending; the
// background retry then translates them (it skips null-lang cards but not lang'd ones).
// No write when nothing matches, so it's a cheap no-op once every card has a language.
// Returns the cards that were stamped so the caller can up-sync the change to the
// cloud (a registered user's next hydration would otherwise overwrite the local stamp
// with the still-null cloud row and the card would be stuck forever).
export function stampLanguageOnPending(lang: string): Promise<StoredCard[]> {
  return enqueue(async () => {
    const cards = await cardsItem.getValue()
    const stamped: StoredCard[] = []
    const next = cards.map((c) => {
      if (c.translation_lang === null && c.translation_status === 'pending') {
        const updated = { ...c, translation_lang: lang }
        stamped.push(updated)
        return updated
      }
      return c
    })
    if (stamped.length > 0) await cardsItem.setValue(next)
    return stamped
  })
}

// Wraps the defined item's .watch so callers never import wxt/storage directly
// (DD §4.5). Returns an unwatch function — call it on teardown (AC 3, AC 6).
export function watch(cb: (cards: StoredCard[]) => void): () => void {
  return cardsItem.watch((newVal) => cb(newVal ?? []))
}
