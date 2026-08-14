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
import { BULK_CHUNK_BUDGET_BYTES, MAX_BULK_CARDS } from '@say-again/shared'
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
  /** Record that this account has local cards which are not (yet) in the cloud, so a
   *  hydrate cannot delete them while that is true (DD-41). Persisted, not in memory:
   *  MV3 evicts the worker constantly, and a flag lost on eviction would let the very
   *  next wake-up hydrate over the cards this upload failed to save. */
  setUploadPending(userId: string): Promise<void>
  /** Record that an upload attempt was actually REFUSED — the fact the sidebar footer
   *  reads (B4). Separate from `setUploadPending` because that one is up for the whole
   *  duration of a perfectly healthy upload, and a footer driven by it would tell a
   *  user whose sign-in is working fine that the server has a problem. This one is
   *  only ever set after a refusal, so the footer says "failed", never "in progress". */
  markUploadFailed(userId: string): Promise<void>
  /** Called only after the LAST chunk has succeeded. Clears the refusal memory too —
   *  the debt is paid, so there is nothing left to warn about (see the repository). */
  clearUploadPending(userId: string): Promise<void>
}

// The serialised size of an array of `n` cards is:
//   '[' + c1 + ',' + c2 + … + cn + ']'  =  2 + sum(size(ci)) + (n - 1)
// so these two constants are the envelope the packer below budgets for, rather than
// a fudge factor. Bytes, not characters: a caption in Japanese or Cyrillic is three
// times its `.length` on the wire, and `Content-Length` is what the server caps.
const JSON_ARRAY_BRACKETS_BYTES = 2
const JSON_ARRAY_SEPARATOR_BYTES = 1

const encoder = new TextEncoder()
const jsonByteLength = (value: unknown): number => encoder.encode(JSON.stringify(value)).length

/**
 * Packs cards into chunks that each serialise within `budget` bytes (DD-41).
 *
 * The input order is preserved exactly — `runMerge` hands this a newest-first list,
 * so chunk 1 carries the newest cards and the last chunk carries the oldest. That
 * ordering is load-bearing, not cosmetic: the server keeps the longest PREFIX of an
 * incoming array that fits the account's remaining free slots, so "newest wins on
 * overflow" only survives chunking if the newest cards are sent first and one at a
 * time (see `runMerge`).
 *
 * A card whose own JSON exceeds `budget` cannot be sent at all — a chunk of one is
 * still too big — so it is returned in `oversized` and NEVER emitted in a chunk.
 * Emitting it would produce a request the endpoint is certain to refuse; reporting it
 * lets the merge fail honestly, which is what keeps the hydrate from deleting
 * anything. It is not reachable from a YouTube caption (it needs a ~128 KB phrase);
 * it is a real dead end, and the honest fix — length limits on `CardSchema` — is
 * recorded as debt rather than smuggled in here.
 */
export function chunkCardsByBytes(
  cards: Card[],
  budget: number = BULK_CHUNK_BUDGET_BYTES,
): { chunks: Card[][]; oversized: Card[] } {
  const chunks: Card[][] = []
  const oversized: Card[] = []

  let current: Card[] = []
  let currentBytes = JSON_ARRAY_BRACKETS_BYTES

  for (const card of cards) {
    const cardBytes = jsonByteLength(card)
    // Alone in a chunk this card would still not fit — no packing decision can help.
    if (JSON_ARRAY_BRACKETS_BYTES + cardBytes > budget) {
      oversized.push(card)
      continue
    }
    const cost = cardBytes + (current.length > 0 ? JSON_ARRAY_SEPARATOR_BYTES : 0)
    if (current.length > 0 && currentBytes + cost > budget) {
      chunks.push(current)
      current = []
      currentBytes = JSON_ARRAY_BRACKETS_BYTES
      current.push(card)
      currentBytes += cardBytes
      continue
    }
    current.push(card)
    currentBytes += cost
  }

  if (current.length > 0) chunks.push(current)

  return { chunks, oversized }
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
//   3. Bulk-upload the (capped) local cards in byte-sized chunks, newest first and
//      SEQUENTIALLY (idempotent, dedup server-side). On ANY failure → 'failed'
//      WITHOUT marking merged, with the upload-pending flag LEFT SET so it retries on
//      a later sign-in/wake-up (AC12) and no hydrate can delete the local cards in the
//      meantime, and with the upload-FAILED flag raised so the sidebar footer can say
//      so (DD-41, B4).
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

  // Everything below is THE UPLOAD BLOCK. `inactive` and `already-merged` returned
  // above and therefore never touch the upload-pending flag — those two paths are
  // unchanged in every respect (DD-41).
  //
  // The flag goes up BEFORE the first chunk and comes down only after the last one
  // has succeeded, so at every instant in between the answer to "does this account
  // have local cards that are not in the cloud?" is yes. It is a SEPARATE fact from
  // `hasMerged` on purpose: clearing `hasMerged` would also re-arm the one-shot
  // settings merge and push this device's settings over newer cloud ones — the exact
  // thing `hasMerged` exists to prevent. Two facts, two homes.
  //
  // Set even when there is nothing to send (no local cards): the clear that follows
  // is then what heals a flag a previous failed attempt left behind. Skipping the
  // pair in that case would let one failed upload block hydration forever for a user
  // who afterwards deleted their local cards.
  await deps.setUploadPending(userId)

  // Pack into requests the endpoint can actually accept. The count cap above is a
  // POLICY about how many cards may be pushed; this is a TRANSPORT bound, and the two
  // are independent because CardSchema limits no string's length — so no card count
  // can bound a byte size (DD-41).
  const { chunks, oversized } = chunkCardsByBytes(cards, BULK_CHUNK_BUDGET_BYTES)

  // SEQUENTIAL, newest chunk first, and this is a correctness requirement rather than
  // caution. The server keeps the longest prefix of each incoming array that fits the
  // account's remaining free slots, so the first request takes the slots. Sent
  // concurrently nothing would be corrupted (the SQL function takes a per-user
  // advisory lock), but WHICH cards survive an over-limit merge would stop being "the
  // newest" and become "whichever request won the lock".
  //
  // A chunk that fails part-way leaves the earlier chunks stored and reports 'failed':
  // markMerged is not called, the whole upload is retried on the next sign-in, and the
  // re-run is a clean no-op for what already landed (`on conflict do nothing` plus the
  // natural-key index). Idempotency is what makes partial failure safe, and it already
  // exists.
  for (const chunk of chunks) {
    const bulkResult = await deps.bulkUploadCards(token, chunk)
    if (!bulkResult.ok) {
      // The refusal actually happened, so now — and only now — the user is told
      // (B4). Marked AFTER the failure rather than beside `setUploadPending` above
      // because that is the whole difference between "your cards did not reach the
      // cloud" and "your cards are on their way", and the sidebar shows this one.
      // A worker evicted between this line and the one above leaves the account
      // upload-pending and unmarked: hydration still blocked, nothing alarming said
      // — the safe direction on both counts.
      await deps.markUploadFailed(userId)
      return { status: 'failed' }
    }
  }

  // A card too big for a request of its own never reached the cloud, so this upload
  // did NOT put every local card there. Reported after the sendable chunks have gone
  // up — those cards are worth saving either way — and reported as a failure, which is
  // what suppresses the hydrate and keeps everything on the device.
  if (oversized.length > 0) {
    await deps.markUploadFailed(userId)
    return { status: 'failed' }
  }

  // Every chunk landed: the debt is paid, and with it any memory of an earlier
  // refusal (the repository clears both here — failed implies pending, and only a
  // completed upload ends either).
  await deps.clearUploadPending(userId)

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
