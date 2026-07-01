// MergeService: pure injectable runMerge (DD §4.7, Story 3.5, AC 1, 2, 5, 6, 12).
// The one-shot first-sign-in counterpart to the SyncEngine: bulk-uploads the
// anonymous local card set (dedup server-side) and non-destructively fills the
// cloud profile settings — exactly once per account. Mirrors sync-engine.ts:
// no direct storage/fetch imports; all deps injected. Worker-owned (NFR13) —
// reads session/token only through injected getters, never forwards the token.
import type { AuthSession } from '@say-again/shared'
import type { Card } from '@say-again/shared'
import type { Settings } from '../storage/settings'
import type { CardApiResult } from './cards-api'

// Local free-card cap (Story 1.7). Locally there can never be more than this
// because saves are capped, but we slice defensively so an over-cap payload is
// never sent (AC1).
const FREE_CARD_LIMIT = 100

export interface MergeDeps {
  getSession(): Promise<AuthSession | null>
  hasMerged(userId: string): Promise<boolean>
  markMerged(userId: string): Promise<void>
  getLocalCards(): Promise<Card[]>
  getLocalSettings(): Promise<Settings>
  bulkUploadCards(token: string, cards: Card[]): Promise<CardApiResult>
  mergeProfileSettings(token: string, settings: Settings): Promise<CardApiResult>
}

export type MergeResult = { status: 'inactive' | 'already-merged' | 'failed' | 'merged' }

// Runs the merge once per account. Ordering guarantees (AC6/AC12):
//   1. No session → inactive (defensive; the worker only calls this with one).
//   2. Already merged for this user.id → short-circuit, do nothing (AC6).
//   3. Bulk-upload the (capped) local cards. On ANY failure → 'failed' WITHOUT
//      marking merged, so it retries on a later sign-in/wake-up (AC12).
//   4. Merge settings non-destructively. Only after BOTH succeed do we mark the
//      account merged — a failed settings merge retries too (the idempotent bulk
//      re-run is harmless). Then 'merged'.
export async function runMerge(deps: MergeDeps): Promise<MergeResult> {
  const session = await deps.getSession()
  if (!session) return { status: 'inactive' }

  const userId = session.user.id
  if (await deps.hasMerged(userId)) return { status: 'already-merged' }

  const token = session.accessToken

  // Cap defensively — never send an over-cap payload (AC1).
  const localCards = await deps.getLocalCards()
  const cards = localCards.slice(0, FREE_CARD_LIMIT)

  const bulkResult = await deps.bulkUploadCards(token, cards)
  if (!bulkResult.ok) return { status: 'failed' }

  // Fill-only-null settings merge (AC5): send local settings as-is; the backend
  // COALESCE keeps any already-set cloud value and fills only the nulls. A
  // null/default local value is fine — the server decides per field.
  const settings = await deps.getLocalSettings()
  const settingsResult = await deps.mergeProfileSettings(token, settings)
  if (!settingsResult.ok) return { status: 'failed' }

  await deps.markMerged(userId)
  return { status: 'merged' }
}
