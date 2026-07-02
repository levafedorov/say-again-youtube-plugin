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
  // NEVER clear merged-user-ids (Story 3.5 AC6) or the outbox (DD-09) — those are
  // simply not touched here (this routine only clears session + card + profile cache).
  await deps.broadcastSessionChanged(involuntary ? 'expired' : undefined)
}
