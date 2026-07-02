// POST /auth/refresh client (Story 3.6, AC5/AC8/AC9/AC11). Pure injectable deps
// (fetch + baseUrl); mirrors cards-api.ts. This is a PUBLIC route — no token in
// the request (the access token is expired at refresh time); the refresh token
// travels in the body. The reject-vs-outage split the backend encodes
// (`unauthenticated` 401 vs `service_unavailable` 503) is what drives the worker's
// AC8 (no sign-out) vs AC9 (sign-out) decision.
import type { AuthSession } from '@say-again/shared'
import { parseErrorCode, type CardApiDeps } from './cards-api'

export type RefreshResult =
  | { ok: true; session: AuthSession }
  // `unauthenticated` = definitive reject (AC9 sign-out). `service_unavailable`
  // and `network_error` = transient (AC8 — keep running on cache, no sign-out).
  | { ok: false; code: 'unauthenticated' | 'service_unavailable' | 'network_error' }

export async function refreshSession(
  deps: CardApiDeps,
  refreshToken: string,
): Promise<RefreshResult> {
  try {
    const res = await deps.fetch(`${deps.baseUrl}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    })
    if (res.ok) {
      const session = (await res.json()) as AuthSession
      return { ok: true, session }
    }
    // A 401 (`unauthenticated`) OR a 400 (`validation_failed` — e.g. a malformed/
    // empty stored refresh token) is a DEFINITIVE reject: retrying can never
    // recover, so sign out (AC9) rather than loop. 503/internal are transient
    // outcomes (no sign-out, keep running on cache and retry later, AC8).
    const code = parseErrorCode(await res.json().catch(() => ({})))
    const definitive = code === 'unauthenticated' || code === 'validation_failed'
    return { ok: false, code: definitive ? 'unauthenticated' : 'service_unavailable' }
  } catch {
    return { ok: false, code: 'network_error' }
  }
}
