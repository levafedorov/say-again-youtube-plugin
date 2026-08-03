// Authenticated cards API client (DD §4.9). Mirrors request-translation.ts:
// pure injectable deps (fetch + baseUrl); no direct network imports.
// No token refresh on 401 — that's Story 3.6 (AC12).
import { CardSchema } from '@say-again/shared'
import type { Card, SrsState } from '@say-again/shared'

export interface CardApiDeps {
  fetch: typeof globalThis.fetch
  baseUrl: string
  /**
   * Raised when the backend answered 2xx with a body that does not match the contract
   * — a non-array card list, an item that fails `CardSchema`, a profile body the shared
   * schema rejects, a portal response with no usable url (SRS §4.19's
   * `backend_contract_mismatch`).
   *
   * INJECTED rather than imported so these modules stay pure: `track` reaches
   * `chrome.storage`, and a client that imported it would drag the storage layer into
   * every unit test of a fetch wrapper. The worker wires it in `background.ts`; a
   * caller that does not care leaves it out and nothing is raised.
   */
  onContractMismatch?: () => void
}

export type CardApiErrorCode =
  | 'network_error'
  | 'unauthenticated'
  | 'service_unavailable'
  | 'validation_failed'
  | 'not_found'
  | 'limit_reached'
  | 'internal'

export type CardApiFailure = { ok: false; code: CardApiErrorCode }
export type CardApiResult = { ok: true } | CardApiFailure
// listCards carries a payload on success but must expose the SAME failure shape
// (incl. `unauthenticated`) so the refresh wrapper can trigger on an expired token
// during hydration (AC13). A malformed/non-array body is a NON-401 non-fatal skip.
export type CardListResult = { ok: true; cards: Card[] } | CardApiFailure

// Exported so merge-api.ts (Story 3.5) reuses the same error mapping.
export function parseErrorCode(json: unknown): CardApiErrorCode {
  const code = (json as { error?: { code?: string } })?.error?.code
  if (
    code === 'unauthenticated' ||
    code === 'service_unavailable' ||
    code === 'validation_failed' ||
    code === 'not_found' ||
    // Story 4.2 (AC6/AC14): the free/anon 100-card server backstop. Whitelisted so
    // it is recognized end-to-end instead of collapsing to 'internal'.
    code === 'limit_reached'
  ) {
    return code
  }
  return 'internal'
}

export async function postCard(
  deps: CardApiDeps,
  token: string,
  card: Card,
): Promise<CardApiResult> {
  try {
    const res = await deps.fetch(`${deps.baseUrl}/cards`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(card),
    })
    if (res.ok) return { ok: true }
    return { ok: false, code: parseErrorCode(await res.json().catch(() => ({}))) }
  } catch {
    return { ok: false, code: 'network_error' }
  }
}

export async function deleteCard(
  deps: CardApiDeps,
  token: string,
  id: string,
): Promise<CardApiResult> {
  try {
    const res = await deps.fetch(`${deps.baseUrl}/cards/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    })
    if (res.ok) return { ok: true }
    return { ok: false, code: parseErrorCode(await res.json().catch(() => ({}))) }
  } catch {
    return { ok: false, code: 'network_error' }
  }
}

// Epic 12 (DD-26, FR40): deliver one rating. The server applies it only if it is
// newer than the stored one — an older rating still answers 200, because "the stored
// state already wins" is a resolved conflict, not a failure to retry.
export async function postReview(
  deps: CardApiDeps,
  token: string,
  id: string,
  state: SrsState,
): Promise<CardApiResult> {
  try {
    const res = await deps.fetch(`${deps.baseUrl}/cards/${encodeURIComponent(id)}/review`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        srs_due_at: state.due_at,
        srs_interval_days: state.interval_days,
        srs_ease: state.ease,
        srs_reps: state.reps,
        srs_reviewed_at: state.reviewed_at,
      }),
    })
    if (res.ok) return { ok: true }
    return { ok: false, code: parseErrorCode(await res.json().catch(() => ({}))) }
  } catch {
    return { ok: false, code: 'network_error' }
  }
}

export async function listCards(
  deps: CardApiDeps,
  token: string,
): Promise<CardListResult> {
  try {
    const res = await deps.fetch(`${deps.baseUrl}/cards`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    })
    // Surface the real error code (incl. `unauthenticated`) so the refresh wrapper
    // can refresh + retry hydration on an expired token (AC13).
    if (!res.ok) return { ok: false, code: parseErrorCode(await res.json().catch(() => ({}))) }
    const json: unknown = await res.json()
    // A malformed/non-array body or schema-invalid items drop hydration but are
    // NOT a session loss — map to a non-401 code so the wrapper leaves it alone.
    if (!Array.isArray(json)) {
      deps.onContractMismatch?.()
      return { ok: false, code: 'internal' }
    }
    const results = json.map((item) => CardSchema.safeParse(item))
    const invalidCount = results.filter((r) => !r.success).length
    if (invalidCount > 0) {
      console.warn(`[SayAgain] listCards: ${invalidCount} item(s) failed schema — skipping hydration`)
      // The count and the code only — never the offending items, which are cards and
      // therefore carry phrase text (AC-102).
      deps.onContractMismatch?.()
      return { ok: false, code: 'internal' }
    }
    return { ok: true, cards: results.map((r) => (r as { success: true; data: Card }).data) }
  } catch {
    return { ok: false, code: 'network_error' }
  }
}
