// SyncEngine: pure injectable runSyncPass (DD §4.7, AC 4-7, 12).
// Mirrors retry-pending.ts: no direct storage/fetch imports; all deps injected.
// Worker-owned — reads session from injected getSession() (NFR13).
import type { Card } from '@say-again/shared'
import type { AuthSession } from '@say-again/shared'
import type { OutboxOp } from '../storage/outbox-repository'
import type { CardApiResult, CardListResult } from './cards-api'

export interface SyncPassDeps {
  getSession(): Promise<AuthSession | null>
  getOutbox(): Promise<OutboxOp[]>
  dequeueOp(op: OutboxOp): Promise<void>
  postCard(token: string, card: Card): Promise<CardApiResult>
  deleteCard(token: string, id: string): Promise<CardApiResult>
  listCards(token: string): Promise<CardListResult>
  applyHydration(cards: Card[]): Promise<void>
}

export interface SyncPassResult {
  status: 'inactive' | 'flushed' | 'partial'
  flushedCount: number
  failedCount: number
  hydrated: boolean
  // Story 4.2 (AC6/AC14): a create op hit the server's free/anon 100-card backstop
  // (limit_reached / 403). The op is parked (dequeued — non-transient, never
  // succeeds on retry), the local card is kept (NFR8/NFR9 — never rolled back), and
  // the worker broadcasts a non-blocking "cloud save blocked — upgrade" notice.
  limitReached: boolean
}

// Flush-before-hydrate ordering (AC5): all outbox ops are sent UP first;
// only if the outbox fully drains does the hydrate DOWN happen.
// A failed op stays queued (AC6) and the pass ends without hydrating.
// Inactive without session (AC12): if no session, return immediately.
export async function runSyncPass(deps: SyncPassDeps): Promise<SyncPassResult> {
  const session = await deps.getSession()
  if (!session) {
    return { status: 'inactive', flushedCount: 0, failedCount: 0, hydrated: false, limitReached: false }
  }

  const token = session.accessToken
  const ops = await deps.getOutbox()

  let flushedCount = 0
  let failedCount = 0
  let limitReached = false

  // Flush all pending ops in order (AC5: all writes up before hydrate down).
  for (const op of ops) {
    let result: CardApiResult
    try {
      if (op.kind === 'create') {
        result = await deps.postCard(token, op.card)
      } else {
        result = await deps.deleteCard(token, op.id)
      }
    } catch {
      // Unexpected throw treated as a network-level failure — keep op queued.
      failedCount++
      continue
    }

    if (result.ok) {
      await deps.dequeueOp(op)
      flushedCount++
    } else if (op.kind === 'create' && result.code === 'limit_reached') {
      // Non-transient: the free/anon cloud cap is hit (Story 4.2, AC6/AC14). Park
      // the op (dequeue so it stops retrying — a 403 never succeeds on retry) and
      // flag the UI. The local card is kept — NOT rolled back (NFR8/NFR9). This is
      // NOT counted as a transient failure; instead we suppress hydration for this
      // pass (below) so the authoritative cloud list can't wipe the just-saved local
      // card in the same tick.
      await deps.dequeueOp(op)
      limitReached = true
    } else {
      // 401, 503, or network_error: keep op queued (no refresh in this story, AC12).
      failedCount++
    }
  }

  // Hydrate only if the outbox is fully drained (AC5: a still-queued delete
  // must not be overwritten by a hydration that includes the deleted card) AND no
  // limit_reached was hit this pass (AC14: keep the just-saved local card visible
  // rather than let the authoritative cloud list overwrite it in the same pass).
  let hydrated = false
  if (failedCount === 0 && !limitReached) {
    // listCards now flows through the refresh wrapper (AC13): a 401 triggers a
    // refresh + retry inside the injected listCards; a malformed body surfaces as
    // a non-401 failure and simply skips hydration (no session loss).
    const listResult = await deps.listCards(token)
    if (listResult.ok) {
      await deps.applyHydration(listResult.cards)
      hydrated = true
    }
  }

  return {
    status: failedCount > 0 ? 'partial' : 'flushed',
    flushedCount,
    failedCount,
    hydrated,
    limitReached,
  }
}
