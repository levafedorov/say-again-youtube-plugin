// MergeService: pure injectable runMerge (DD §4.7, Story 3.5, AC 1, 2, 5, 6, 12).
// The sign-in counterpart to the SyncEngine: bulk-uploads the local card set (dedup
// server-side) and non-destructively fills the cloud profile settings. Mirrors
// sync-engine.ts: no direct storage/fetch imports; all deps injected. Worker-owned
// (NFR13) — reads session/token only through injected getters, never forwards the token.
//
// Data-loss fix (2026-07-21): the CARD upload is re-runnable on every actual sign-in
// (opts.reuploadIfMerged), NOT one-shot. Without this, cards saved while signed-out on
// a LATER sign-in — or written outside the outbox (a bulk import) — were never
// re-uploaded, so the sign-in hydrate (which treats the cloud as authoritative,
// align-on-403) silently wiped them. Re-uploading first (idempotent) guarantees the
// cloud contains them before hydrate pulls it back. The SETTINGS merge stays one-shot
// (guarded by hasMerged) so repeat sign-ins don't push local settings over newer cloud
// ones. Hydration itself is deliberately unchanged — the cloud stays the single source
// of truth for the card list.
import type { AuthSession } from '@say-again/shared'
import type { Card } from '@say-again/shared'
// Transport cap for one bulk upload: BulkCardsRequestSchema rejects a payload larger
// than MAX_BULK_CARDS (validation_failed), so we never ship more than this in one call.
// Normal saves are already capped locally, but a bulk import can exceed it — when it
// does, send the NEWEST cards by created_at. The server's bulk backstop keeps the newest
// incoming cards that fit the account's remaining free slots, so shipping the newest here
// keeps that "keep newest on overflow" policy consistent end-to-end. Sourced from shared
// so it can never disagree with the schema's maxLength.
import { MAX_BULK_CARDS } from '@say-again/shared'
import type { Settings } from '../storage/settings'
import type { CardApiResult } from './cards-api'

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

export interface MergeOptions {
  // true on an actual sign-in (session-established): re-upload the local cards even if
  // the account already merged, so signed-out / bulk-imported cards reach the cloud
  // before hydrate. false (default, a worker revival): an already-merged account is a
  // no-op — avoids re-uploading on every MV3 wake-up.
  reuploadIfMerged?: boolean
}

// Runs the sign-in merge. Ordering guarantees (AC6/AC12):
//   1. No session → inactive (defensive; the worker only calls this with one).
//   2. Already merged AND not a re-upload pass → short-circuit, do nothing (AC6).
//   3. Bulk-upload the (capped) local cards (idempotent, dedup server-side). On ANY
//      failure → 'failed' WITHOUT marking merged, so it retries on a later
//      sign-in/wake-up (AC12).
//   4. FIRST merge only: merge settings non-destructively, then mark the account merged
//      — a failed settings merge retries too (the idempotent bulk re-run is harmless).
//      On a re-upload pass of an already-merged account, settings are left untouched.
export async function runMerge(deps: MergeDeps, opts: MergeOptions = {}): Promise<MergeResult> {
  const session = await deps.getSession()
  if (!session) return { status: 'inactive' }

  const userId = session.user.id
  const alreadyMerged = await deps.hasMerged(userId)
  if (alreadyMerged && !opts.reuploadIfMerged) return { status: 'already-merged' }

  const token = session.accessToken

  // Cap the payload to the transport limit, keeping the NEWEST cards (by created_at) so
  // when the local set is over-cap the most recent captures are the ones that reach the
  // cloud — matching the server's keep-newest-on-overflow backstop.
  const localCards = await deps.getLocalCards()
  const cards = [...localCards]
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, MAX_BULK_CARDS)

  const bulkResult = await deps.bulkUploadCards(token, cards)
  if (!bulkResult.ok) return { status: 'failed' }

  // Settings merge + mark are ONE-SHOT per account (first sign-in only). Skipped on a
  // re-upload pass so repeat sign-ins never push local settings over newer cloud ones.
  if (!alreadyMerged) {
    // Fill-only-null settings merge (AC5): send local settings as-is; the backend
    // COALESCE keeps any already-set cloud value and fills only the nulls. A
    // null/default local value is fine — the server decides per field.
    const settings = await deps.getLocalSettings()
    const settingsResult = await deps.mergeProfileSettings(token, settings)
    if (!settingsResult.ok) return { status: 'failed' }
    await deps.markMerged(userId)
  }

  return { status: 'merged' }
}
