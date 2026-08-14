// SyncEngine: pure injectable runSyncPass (DD §4.7, AC 4-7, 12).
// Mirrors retry-pending.ts: no direct storage/fetch imports; all deps injected.
// Worker-owned — reads session from injected getSession() (NFR13).
import type { Card, SrsState } from '@say-again/shared'
import type { AuthSession } from '@say-again/shared'
import type { OutboxOp } from '../storage/outbox-repository'
import type { CardApiResult, CardListResult } from './cards-api'

export interface SyncPassDeps {
  getSession(): Promise<AuthSession | null>
  /** Called TWICE per pass and it must be a fresh read both times (DW-51): once to take
   *  the queue this pass will flush, and once immediately before the hydration, to find
   *  out whether the user queued anything while the download was in flight. A cached or
   *  memoised implementation would answer the second question with the first answer and
   *  silently restore the vanishing-card defect. */
  getOutbox(): Promise<OutboxOp[]>
  dequeueOp(op: OutboxOp): Promise<void>
  postCard(token: string, card: Card): Promise<CardApiResult>
  deleteCard(token: string, id: string): Promise<CardApiResult>
  postReview(token: string, id: string, state: SrsState): Promise<CardApiResult>
  listCards(token: string): Promise<CardListResult>
  applyHydration(cards: Card[]): Promise<void>
  /** Monotonic counter bumped at the START of every sign-out. Snapshotted when the pass
   *  begins; re-read immediately before applyHydration. A changed value means a sign-out
   *  landed during the pass and the download belongs to an account that has left. */
  getSignOutEpoch(): number
  /** "This account has local cards that are not in the cloud" (DD-41), read from the
   *  flag the sign-in merge maintains. Called TWICE per pass for the same reason
   *  `getOutbox` is, and it must be a fresh read both times: once before the download
   *  (so a known-pending upload does not even cost a round trip), and once immediately
   *  before the hydration write, because a sign-in merge can START while that download
   *  is in flight. Only the HYDRATE is skipped — the flush above still runs. */
  isUploadPending(): Promise<boolean>
}

export interface SyncPassResult {
  status: 'inactive' | 'flushed' | 'partial'
  flushedCount: number
  failedCount: number
  hydrated: boolean
}

// Flush-before-hydrate ordering (AC5): all outbox ops are sent UP first;
// only if the outbox fully drains does the hydrate DOWN happen.
// A failed op stays queued (AC6) and the pass ends without hydrating.
// Inactive without session (AC12): if no session, return immediately.
export async function runSyncPass(deps: SyncPassDeps): Promise<SyncPassResult> {
  const session = await deps.getSession()
  if (!session) {
    return { status: 'inactive', flushedCount: 0, failedCount: 0, hydrated: false }
  }

  // Sign-out epoch snapshot (DW-49). Everything below belongs to the account whose
  // session was just read; the pass then spends a whole network round-trip before it
  // writes anything. If a Sign out lands in that window it clears the card cache, and a
  // late hydration would write the DEPARTED account's cards straight back — where nothing
  // ever removes them, because the next pass sees no session and stops. A different
  // account signing in on this machine would then bulk-upload them into its own cloud.
  // Same counter, same shape as the pre-persist check in authed-request.ts.
  const signOutEpochAtStart = deps.getSignOutEpoch()

  const token = session.accessToken
  const ops = await deps.getOutbox()

  let flushedCount = 0
  let failedCount = 0

  // Flush all pending ops in order (AC5: all writes up before hydrate down).
  for (const op of ops) {
    let result: CardApiResult
    try {
      if (op.kind === 'create') {
        result = await deps.postCard(token, op.card)
      } else if (op.kind === 'review') {
        result = await deps.postReview(token, op.id, op.state)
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
    } else if (op.kind === 'review' && result.code === 'not_found') {
      // The card is gone server-side (deleted on another device, or it never reached
      // the cloud). Non-transient: retrying can never succeed, and the local schedule
      // is already correct — drop the op instead of wedging the queue behind it.
      await deps.dequeueOp(op)
    } else if ((op.kind === 'review' || op.kind === 'delete') && result.code === 'validation_failed') {
      // The server has rejected the payload itself (400). Like `not_found` above this is
      // a verdict, not a hiccup: the identical bytes will be rejected on every retry, so
      // keeping the op only costs the user the hydrate below — which is gated on a fully
      // drained outbox, so ONE stuck op silently stops their cards arriving from their
      // other devices, with nothing shown on screen. Dropping is the lesser harm here
      // because little is lost: a rating is already applied locally (DD-26) and a delete
      // has already removed the card on this device.
      //
      // Deliberately NOT extended to `create`: dropping a create means the card never
      // reaches the cloud, and the align-on-403 hydrate below would then remove it
      // locally too — silently losing something the user saved. A create that fails
      // validation is close to impossible anyway (both sides validate with the SAME
      // shared CardSchema), so the blunt behaviour is reserved for the case where the
      // cost of being wrong is a lost card. The general "nothing bounds how long an op
      // may keep failing" gap is recorded as DW-60.
      await deps.dequeueOp(op)
    } else if (op.kind === 'create' && result.code === 'limit_reached') {
      // The server's free/anon 100-card backstop rejected this create (403, Story
      // 4.2 AC6). A 403 is non-transient — retrying never succeeds — so drop the op.
      // Crucially this is NOT counted as a transient failure, so it does not block
      // the hydrate below: on a fully-drained pass (failedCount === 0) the local list
      // converges to the server's authoritative card list, the rejected card drops
      // out, and the local count becomes the true server count (so `atLimit` turns on
      // → the standard limit-reached notice + Upgrade show, AC2/AC6). Caveat: if a
      // SIBLING op fails transiently in this same pass (failedCount > 0), hydration is
      // skipped this pass (AC5 gate below), so the alignment — and therefore the
      // notice — is deferred to the next fully-drained pass. Self-healing: the rejected
      // card is never lost, just not yet reconciled. Align-on-403 (Lev, 2026-07-07)
      // supersedes the earlier AC14 "keep local" reconciliation: the server is the
      // single source of truth for the card list, so no orphaned local-only card is
      // left to be wiped later.
      await deps.dequeueOp(op)
    } else {
      // 401, 503, or network_error: keep op queued (no refresh in this story, AC12).
      failedCount++
    }
  }

  // Hydrate only if the outbox is fully drained (AC5: a still-queued delete
  // must not be overwritten by a hydration that includes the deleted card). A
  // limit_reached create does NOT block hydration (align-on-403): letting the
  // authoritative cloud list overwrite local is exactly how the server-rejected
  // card is reconciled away, so the local list can never diverge from the server.
  // FOURTH hydration guard (DD-41), beside the three that already live in this
  // function: a non-empty outbox (AC5), a re-read that found something queued again
  // (DW-51), and a sign-out landing mid-flight (DD-29, DW-49). All four say the same
  // thing in different words — do not let the cloud overwrite local while we know
  // local holds something the cloud does not.
  //
  // The fact this one reads is the sign-in merge's own: while a bulk upload is
  // outstanding, the cloud list is by definition missing cards this device has, and
  // hydration treats the cloud as authoritative (DD-26) — so hydrating here is
  // precisely the "sign in and my cards vanished" defect (DW-147).
  //
  // It lives HERE, in the pass, and not at the two `runSync()` call sites. There are
  // two today (`auth/session-established` and worker startup), a third arrives with
  // any alarm-driven pass, and a data-loss rule re-stated at each caller is a rule
  // that will be forgotten at the next one. Every future caller inherits this one
  // without knowing it exists.
  //
  // What it cannot do, said plainly: a persistent upload failure now blocks hydration
  // for that account, so cards created on another device stop arriving, with only the
  // cards-panel footer state to say so. That is the deliberate direction of the trade
  // — keeping what the user has beats fetching what they might.
  let hydrated = false
  if (failedCount === 0 && !(await deps.isUploadPending())) {
    // listCards now flows through the refresh wrapper (AC13): a 401 triggers a
    // refresh + retry inside the injected listCards; a malformed body surfaces as
    // a non-401 failure and simply skips hydration (no session loss).
    const listResult = await deps.listCards(token)
    if (listResult.ok) {
      // Re-read the OUTBOX immediately before the write, for the same reason the epoch is
      // re-read below: the snapshot taken at the top of this pass is a whole network
      // round-trip old by now, and the user keeps using the product during that round-trip
      // (DW-51). A card saved while `listCards` was in flight is not in that snapshot, is
      // not yet on the server, and is therefore not in the list about to REPLACE the local
      // one — so hydrating here deletes a card the user just watched appear. It comes back
      // on its own, on the next pass about a minute later; what the user saw in between was
      // "I saved it and it vanished". The mirror case is a card deleted mid-fetch flickering
      // back to life. T-33 acknowledges millisecond windows; this one is a network trip.
      //
      // Anything still queued at this point is by definition an op this pass did NOT send:
      // the `failedCount === 0` gate above means every op in the start snapshot was either
      // flushed or deliberately dropped, and both of those dequeue. So a non-empty read
      // means "the user changed something while we were downloading" — and the whole point
      // of the flush-before-hydrate ordering (AC5) is that such a change travels UP before
      // anything comes DOWN. So skip the hydration for this pass. Deliberately NOT a
      // hand-rolled merge of the server list with the queue: that would be a second, subtler
      // copy of the reconciliation rules `applyHydration` already owns (DD-26), living in
      // the one place where getting them wrong loses a card.
      //
      // Skipping costs the user nothing, because the pass that does hydrate is immediate
      // rather than a minute away: the enqueue that put this op here also woke the worker
      // (`outboxRepo.watch` → `runSync`), and that call, finding this pass in flight, armed
      // the trailing re-run that fires the moment this pass returns (background.ts). The
      // re-run is gated on the pass having SUCCEEDED — which is exactly why a
      // hydration-skipped pass still reports `status: 'flushed'`; see the return below.
      //
      // What this does NOT close, said plainly because a comment this long otherwise reads
      // as "solved": a save landing AFTER this read, but before the hydration write below
      // has finished persisting, is still wiped. The window is not gone, it is shrunk — from
      // a whole network round-trip (which is the entire complaint in DW-51) to the few
      // milliseconds between this read and that write. That shrinking is the whole
      // user-visible difference: the card no longer disappears for a minute, it flickers,
      // because the enqueue that lost the race also armed the trailing pass, which puts the
      // card straight back. Reading more carefully cannot close the rest — `chrome.storage`
      // has no compare-and-swap, so nothing here can make "read the queue" and "replace the
      // card list" one atomic step. That needs the single long-lived store shared across
      // contexts (T-29, T-14). DW-21/T-33 is the pre-existing sibling of exactly this
      // family — the same few-millisecond lost-update window, on the card cache rather than
      // the outbox, accepted for the same reason — and the two close together or not at all.
      const stillQueued = await deps.getOutbox()
      // Re-read for exactly the same reason, and it is not the same question as the
      // one asked above the download: a SIGN-IN can land inside this round trip
      // (`auth/session-established` runs the merge, and a pass started by the worker
      // waking up may already be in flight). The flag then goes up after the check
      // above passed, and the list we are about to write is one fetched before that
      // account's local cards were uploaded (DD-41).
      const uploadPending = await deps.isUploadPending()
      // Re-read the epoch IMMEDIATELY before the write, not the session (DW-49): "there is
      // a session now" would wave through the case where the user signed out and straight
      // back in as ANOTHER account — a session exists, but not this download's. The epoch
      // answers the question that actually matters: has a sign-out happened at all since
      // this pass started? If it has, drop the write silently — no notice, no retry; the
      // first pass after a fresh sign-in hydrates normally.
      if (
        stillQueued.length === 0 &&
        !uploadPending &&
        deps.getSignOutEpoch() === signOutEpochAtStart
      ) {
        await deps.applyHydration(listResult.cards)
        hydrated = true
      }
    }
  }

  return {
    // 'flushed' means what it has always meant, and a pass that skipped the hydration
    // (DW-51) reports it too: the status describes the UP direction — nothing failed,
    // nothing is stuck — and `hydrated` is the field that describes the DOWN one. Two
    // reasons, both load-bearing. It is the truth: the outbox really did drain, and
    // calling that 'partial' would claim an op failed when none did. And the worker
    // treats 'flushed' as "this pass succeeded", which is the condition on the trailing
    // re-run that chases the ops which arrived mid-pass (background.ts) — downgrading the
    // status here would disarm the very re-run that makes the skip harmless, and the user
    // would end up waiting for the one-minute alarm after all. Alarm behaviour is
    // untouched either way: only 'inactive' clears the sync alarm.
    status: failedCount > 0 ? 'partial' : 'flushed',
    flushedCount,
    failedCount,
    hydrated,
  }
}
