// Durable outbox for cloud card sync (DD §4.7, AC 4-6).
// Mirrors cards-repository.ts: defineItem + serialized writeChain.
// Content script enqueues ops on save/delete; the worker flushes them.
import { storage } from 'wxt/storage'
import { fromSrsState, type Card, type SrsState } from '@say-again/shared'

export type OutboxOp =
  | { kind: 'create'; card: Card }
  | { kind: 'delete'; id: string }
  // Epic 12 (DD-26): a rating is its own op, NOT a re-create — `POST /cards` runs
  // the free-tier limit backstop and overwrites unconditionally, which is exactly
  // the wrong semantics for a rating.
  | { kind: 'review'; id: string; state: SrsState }

const outboxItem = storage.defineItem<OutboxOp[]>('local:cards-outbox', {
  fallback: [],
})

// Pure coalesce reducer: applies one new op to the existing queue, cancelling
// create+delete pairs for the same card id (AC4). Exported for unit tests.
export function coalesce(ops: OutboxOp[], newOp: OutboxOp): OutboxOp[] {
  if (newOp.kind === 'delete') {
    const hasPendingCreate = ops.some(
      (op) => op.kind === 'create' && op.card.id === newOp.id,
    )
    // A delete also cancels any pending rating for that card — rating a card we are
    // about to delete must not resurrect it, and the server would answer "zero rows"
    // anyway (DD-26).
    const withoutReviews = ops.filter((op) => !(op.kind === 'review' && op.id === newOp.id))
    if (hasPendingCreate) {
      // AC4: create + delete of same id cancel each other — send nothing.
      return withoutReviews.filter((op) => !(op.kind === 'create' && op.card.id === newOp.id))
    }
    // Deduplicate any existing delete for the same id (idempotent re-enqueue).
    return [...withoutReviews.filter((op) => !(op.kind === 'delete' && op.id === newOp.id)), newOp]
  }
  if (newOp.kind === 'review') {
    // The card has not reached the cloud yet: fold the rating INTO the pending create
    // instead of appending an op that would 404 (the row does not exist server-side).
    const pendingCreate = ops.find((op) => op.kind === 'create' && op.card.id === newOp.id)
    if (pendingCreate && pendingCreate.kind === 'create') {
      return ops.map((op) =>
        op === pendingCreate
          ? { kind: 'create', card: { ...pendingCreate.card, ...fromSrsState(newOp.state) } }
          : op,
      )
    }
    // Only the newest rating for a card is worth sending — the server keeps the newer
    // one regardless, so sending the older one first is pure noise.
    const existing = ops.find((op) => op.kind === 'review' && op.id === newOp.id)
    if (existing && existing.kind === 'review') {
      const keepExisting =
        !!existing.state.reviewed_at &&
        (!newOp.state.reviewed_at || existing.state.reviewed_at > newOp.state.reviewed_at)
      if (keepExisting) return ops
      return ops.map((op) => (op === existing ? newOp : op))
    }
    return [...ops, newOp]
  }
  // create: deduplicate on id (a retry re-enqueue replaces the existing create).
  return [...ops.filter((op) => !(op.kind === 'create' && op.card.id === newOp.card.id)), newOp]
}

// Serialize every write through one chain (same reason as cards-repository.ts).
let writeChain: Promise<unknown> = Promise.resolve()

function enqueueWrite(op: () => Promise<void>): Promise<void> {
  const run = writeChain.then(op, op)
  writeChain = run.catch(() => {})
  return run
}

export function enqueue(newOp: OutboxOp): Promise<void> {
  return enqueueWrite(async () => {
    const ops = await outboxItem.getValue()
    await outboxItem.setValue(coalesce(ops, newOp))
  })
}

export function dequeue(op: OutboxOp): Promise<void> {
  return enqueueWrite(async () => {
    const ops = await outboxItem.getValue()
    if (op.kind === 'create') {
      // Remove only the create we ACTUALLY sent — matched by the mutable translation
      // fields, not by id alone. Between the SyncEngine's queue snapshot and this
      // dequeue, a concurrent retry pass can coalesce a NEWER create for the same id
      // (same card, now with the finished translation) into the queue. An id-only
      // filter would wrongly drop that fresh op, so the cloud would keep the
      // translation-less card and the next hydrate would flip it back to
      // "Translating…". Matching the translation fields leaves the newer create queued
      // to be sent on the next pass. (The immutable fields are identical for one id, so
      // comparing the translation trio uniquely identifies the sent version.)
      await outboxItem.setValue(
        ops.filter(
          (o) =>
            !(
              o.kind === 'create' &&
              o.card.id === op.card.id &&
              o.card.translation === op.card.translation &&
              o.card.translation_status === op.card.translation_status &&
              o.card.translation_lang === op.card.translation_lang
            ),
        ),
      )
    } else if (op.kind === 'review') {
      // Same reasoning as the create branch: drop only the rating we actually sent.
      // A newer rating coalesced in while the request was in flight stays queued.
      await outboxItem.setValue(
        ops.filter(
          (o) =>
            !(
              o.kind === 'review' &&
              o.id === op.id &&
              o.state.reviewed_at === op.state.reviewed_at
            ),
        ),
      )
    } else {
      await outboxItem.setValue(
        ops.filter((o) => !(o.kind === 'delete' && o.id === op.id)),
      )
    }
  })
}

export async function getAll(): Promise<OutboxOp[]> {
  await writeChain.catch(() => {})
  return outboxItem.getValue()
}

export function clear(): Promise<void> {
  return enqueueWrite(() => outboxItem.setValue([]))
}

export function watch(cb: (ops: OutboxOp[]) => void): () => void {
  return outboxItem.watch((newVal) => cb(newVal ?? []))
}
