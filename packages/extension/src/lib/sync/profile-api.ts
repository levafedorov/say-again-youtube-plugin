// Authenticated profile API client (Story 3.7, AC1/AC3/AC7). Mirrors
// merge-api.ts / cards-api.ts: pure injectable deps (CardApiDeps: fetch +
// baseUrl); reuses parseErrorCode + the CardApi result shapes. These run in the
// worker ONLY, routed through runAuthorized so an expired token refreshes
// transparently (AC7) — never called directly from a content-script store.
import {
  GetProfileResponseSchema,
  type GetProfileResponse,
  type ProfileUpdateRequest,
} from '@say-again/shared'
import {
  parseErrorCode,
  type CardApiDeps,
  type CardApiFailure,
  type CardApiResult,
} from './cards-api'

// GET /profile carries a payload on success but exposes the SAME failure shape
// (incl. `unauthenticated`) so the refresh wrapper can refresh + retry on an
// expired token. A malformed body is a NON-401 non-fatal skip (mirror listCards).
export type ProfileGetResult =
  | { ok: true; profile: GetProfileResponse }
  | CardApiFailure

// GET /profile — down-sync (AC1). On res.ok, parse the body with the shared
// schema; a malformed body maps to `internal` (non-401) so it doesn't trigger
// sign-out.
export async function getProfile(
  deps: CardApiDeps,
  token: string,
): Promise<ProfileGetResult> {
  try {
    const res = await deps.fetch(`${deps.baseUrl}/profile`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!res.ok) return { ok: false, code: parseErrorCode(await res.json().catch(() => ({}))) }
    const json: unknown = await res.json()
    const parsed = GetProfileResponseSchema.safeParse(json)
    if (!parsed.success) {
      console.warn('[SayAgain] getProfile: malformed body — skipping profile hydration')
      // A 200 whose body the shared schema rejects is the client and the server
      // disagreeing about the contract — `backend_contract_mismatch` (SRS §4.19, `error_occurred`).
      deps.onContractMismatch?.()
      return { ok: false, code: 'internal' }
    }
    return { ok: true, profile: parsed.data }
  } catch {
    return { ok: false, code: 'network_error' }
  }
}

// PATCH /profile — up-sync (AC3). Sends ONLY the two mutable settings (the
// backend schema strips anything else — AC5/AC11).
export async function updateProfile(
  deps: CardApiDeps,
  token: string,
  settings: ProfileUpdateRequest,
): Promise<CardApiResult> {
  try {
    const res = await deps.fetch(`${deps.baseUrl}/profile`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        native_language: settings.native_language,
        hover_to_pause: settings.hover_to_pause,
      }),
    })
    if (res.ok) return { ok: true }
    return { ok: false, code: parseErrorCode(await res.json().catch(() => ({}))) }
  } catch {
    return { ok: false, code: 'network_error' }
  }
}
