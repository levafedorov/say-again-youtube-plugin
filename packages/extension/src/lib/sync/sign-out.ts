// The ONE sign-out routine for BOTH explicit (AC4) and involuntary (AC7/AC9)
// sign-out (DD-09). Pure and injected (mirrors sync-engine / merge-service) so it
// is unit-testable without mounting the worker. Explicit and involuntary end in
// the IDENTICAL terminal state — the only differences: explicit revokes the token
// server-side (an already-invalid token can't be revoked, so involuntary skips
// it) and involuntary surfaces the sign-in prompt via the broadcast reason.
import type { AuthSession } from '@say-again/shared'

export interface SignOutDeps {
  getSession(): Promise<AuthSession | null>
  clearSession(): Promise<void>
  // Clear the LOCAL CARD CACHE — AC4/7/9 "the sidebar empties". cardsRepo.setAll([]).
  clearCardCache(): Promise<void>
  // Clear the PROFILE CACHE (Story 3.7 AC8) — a signed-out user has no cloud
  // profile; a stale subscription/settings view must not leak across accounts.
  clearProfileCache(): Promise<void>
  // Clear the OUTBOX (cross-account leak fix, Epic 3 retro 2026-07-02). Pending
  // card ops belong to the account that enqueued them; if left in place they would
  // flush under the NEXT account to sign in on this device (account A's phrase
  // uploaded to account B). The card cache is already cleared above, so a never-
  // synced op has no local card to recover anyway — dropping it is strictly safer
  // than leaking it. Anonymous saves after sign-out repopulate a fresh outbox and
  // reach the next account via the first-sign-in MergeService, so this does not
  // touch the anonymous overlap. (Only merged-user-ids survives — see below.)
  clearOutbox(): Promise<void>
  // Best-effort server-side revoke (POST /auth/signout). Explicit case only.
  signOutRemote(accessToken: string): Promise<void>
  // Broadcast auth/session-changed so every open sidebar re-pulls (AC15).
  broadcastSessionChanged(reason?: 'expired'): Promise<void>
}

export async function performSignOut(
  deps: SignOutDeps,
  { involuntary }: { involuntary: boolean },
): Promise<void> {
  const session = await deps.getSession()
  if (session && !involuntary) {
    try {
      await deps.signOutRemote(session.accessToken)
    } catch (err) {
      console.error('[SayAgain] sign-out network call failed (clearing locally anyway)', err)
    }
  }
  await deps.clearSession()
  // Best-effort card-cache clear: a storage-write failure here must NOT skip the
  // broadcast below — otherwise open sidebars would never re-pull (and the
  // involuntary sign-in prompt would never surface). Log and continue.
  try {
    await deps.clearCardCache()
  } catch (err) {
    console.error('[SayAgain] failed to clear the local card cache on sign-out', err)
  }
  // Profile-cache clear, guarded the same way (AC8): a storage-write failure must
  // NOT skip the broadcast below.
  try {
    await deps.clearProfileCache()
  } catch (err) {
    console.error('[SayAgain] failed to clear the profile cache on sign-out', err)
  }
  // Outbox clear, guarded the same way: a storage-write failure must NOT skip the
  // broadcast below (cross-account leak fix — see clearOutbox in SignOutDeps).
  try {
    await deps.clearOutbox()
  } catch (err) {
    console.error('[SayAgain] failed to clear the outbox on sign-out', err)
  }
  // NEVER clear merged-user-ids (Story 3.5 AC6) — it must survive sign-out so a
  // re-sign-in to the SAME account does not re-run the first-sign-in merge.
  await deps.broadcastSessionChanged(involuntary ? 'expired' : undefined)
}
