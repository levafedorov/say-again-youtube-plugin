// Durable outbox for cloud card sync (DD §4.7, AC 4-6).
// Mirrors cards-repository.ts: defineItem + serialized writeChain.
// Content script enqueues ops on save/delete; the worker flushes them.
import { storage } from 'wxt/storage'
import type { Card } from '@say-again/shared'

export type OutboxOp =
  | { kind: 'create'; card: Card }
  | { kind: 'delete'; id: string }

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
    if (hasPendingCreate) {
      // AC4: create + delete of same id cancel each other — send nothing.
      return ops.filter((op) => !(op.kind === 'create' && op.card.id === newOp.id))
    }
    // Deduplicate any existing delete for the same id (idempotent re-enqueue).
    return [...ops.filter((op) => !(op.kind === 'delete' && op.id === newOp.id)), newOp]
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
