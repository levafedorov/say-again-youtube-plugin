// The ONE refresh-aware authenticated request path in the worker (DD §4.9,
// AC5–9, AC12). Every authenticated worker→Node call flows through here; no
// client duplicates the 401 mechanics (single enforcement boundary). Pure and
// injected (mirrors sync-engine.ts / merge-service.ts — no wxt/storage, no
// global fetch): the worker supplies getSession/setSession/refresh/onSessionLost
// and owns the single-flight promise via the get/setInFlightRefresh accessors.
//
// The 401 protocol:
//   - run the request with the current access token;
//   - on `unauthenticated`, do a SINGLE-FLIGHT refresh (concurrent 401s share
//     ONE POST /auth/refresh — AC6), persist the (rotated) session, and retry the
//     request EXACTLY once;
//   - retry still 401 → LOOP GUARD: no second refresh, sign out (AC7);
//   - refresh definitively rejected (401) → sign out (AC9);
//   - refresh unreachable (503 / network) → NO sign-out, return the original 401
//     so the caller leaves the work queued to retry later (AC8).
import type { AuthSession } from '@say-again/shared'
import type { CardApiFailure } from './cards-api'
import type { RefreshResult } from './refresh-api'

export type SessionLostReason = 'expired'

export interface AuthedRequestDeps {
  getSession(): Promise<AuthSession | null>
  setSession(session: AuthSession): Promise<void>
  refresh(refreshToken: string): Promise<RefreshResult>
  onSessionLost(reason: SessionLostReason): Promise<void>
  // Single-flight state, owned by the worker (a module-level variable). Shared
  // across concurrent runAuthorized calls so N simultaneous 401s → ONE refresh.
  getInFlightRefresh(): Promise<RefreshResult> | null
  setInFlightRefresh(promise: Promise<RefreshResult> | null): void
  // Monotonic counter bumped by the worker whenever a sign-out starts. A refresh
  // compares it before persisting: if it changed, a sign-out happened mid-refresh
  // and the refreshed session must NOT be written back (would resurrect a session
  // the user just ended — the tokens must be gone after sign-out, NFR13).
  getSignOutEpoch(): number
}

// requestFn returns a discriminated result: `{ ok: true } & S` on success (S is
// the empty object for postCard/deleteCard, `{ cards }` for listCards) or a
// shared CardApiFailure. runAuthorized returns the same shape.
type Authed<S> = ({ ok: true } & S) | CardApiFailure

export async function runAuthorized<S>(
  deps: AuthedRequestDeps,
  requestFn: (token: string) => Promise<Authed<S>>,
): Promise<Authed<S>> {
  const session = await deps.getSession()
  // Unreachable in the sync/merge flows (they guard the session first), but keep
  // the wrapper total: with no session there is nothing to authorize.
  if (!session) return { ok: false, code: 'unauthenticated' }

  const result = await requestFn(session.accessToken)
  // Success, or a non-401 failure (network/503/internal): pass through untouched —
  // those are the caller's normal retry path, not a session problem.
  if (result.ok || result.code !== 'unauthenticated') return result

  // 401 → single-flight refresh. The rotated session is persisted INSIDE the
  // single-flight critical section (before the shared promise is released), so a
  // later caller always reads the freshest refresh token, never a stale one.
  const refreshResult = await runSingleFlightRefresh(deps, session.refreshToken)

  if (refreshResult.ok) {
    // Retry EXACTLY once with the new access token (the rotated session is already
    // persisted by runSingleFlightRefresh).
    const retry = await requestFn(refreshResult.session.accessToken)
    if (!retry.ok && retry.code === 'unauthenticated') {
      // Loop guard (AC7): a fresh token still 401s → definitive failure. Do NOT
      // refresh again; sign out.
      await deps.onSessionLost('expired')
    }
    return retry
  }

  if (refreshResult.code === 'unauthenticated') {
    // Definitively rejected refresh token (revoked/expired) → sign out (AC9).
    await deps.onSessionLost('expired')
    return result
  }

  // Refresh unreachable (503 / network) → NO sign-out (AC8). Return the original
  // 401 so the caller leaves its work queued and retries when connectivity returns.
  return result
}

// Share one in-flight refresh across concurrent callers: the first starts it and
// stores the promise; the rest await the same promise. Cleared when it settles so
// a later 401 can start a fresh refresh (AC6).
async function runSingleFlightRefresh(
  deps: AuthedRequestDeps,
  fallbackRefreshToken: string,
): Promise<RefreshResult> {
  const existing = deps.getInFlightRefresh()
  if (existing) return existing
  // Start ONE shared refresh. Read the FRESHEST refresh token at refresh time —
  // a prior single-flight refresh that already settled may have rotated it since
  // the caller captured its session (Supabase rotates the refresh token on every
  // refresh); the caller's token is only a fallback if the session has vanished.
  // Persist the rotated session HERE, before the shared promise is released, so
  // any later caller reads the new token instead of re-refreshing with a consumed
  // one (which would 401 and falsely sign the user out).
  const epochAtStart = deps.getSignOutEpoch()
  const promise = (async (): Promise<RefreshResult> => {
    const current = await deps.getSession()
    const result = await deps.refresh(current?.refreshToken ?? fallbackRefreshToken)
    if (!result.ok) return result
    // A sign-out that landed while we were refreshing means the user (or an
    // involuntary path) ended this session — do NOT resurrect it by writing the
    // refreshed session back. Report a transient outcome so runAuthorized neither
    // retries the request nor signs out again (the session is already cleared).
    if (deps.getSignOutEpoch() !== epochAtStart) return { ok: false, code: 'service_unavailable' }
    await deps.setSession(result.session)
    return result
  })()
  deps.setInFlightRefresh(promise)
  try {
    return await promise
  } finally {
    deps.setInFlightRefresh(null)
  }
}
