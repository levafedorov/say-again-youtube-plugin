// Authenticated billing API client (Story 4.3, AC2/AC13/AC14). Mirrors
// profile-api.ts: pure injectable deps (CardApiDeps: fetch + baseUrl); reuses
// parseErrorCode + the CardApi failure shape. Runs in the WORKER only, routed
// through runAuthorized so an expired token refreshes transparently — never called
// directly from a content-script store.
import {
  parseErrorCode,
  type CardApiDeps,
  type CardApiFailure,
} from './cards-api'

// POST /billing/portal carries a { url } payload on success but exposes the SAME
// failure shape (incl. `unauthenticated`) so the refresh wrapper can refresh +
// retry on an expired token. `not_found` is already whitelisted in parseErrorCode
// (AC14), so a 404 parses through as { code: 'not_found' } instead of 'internal'.
export type PortalSessionResult =
  | { ok: true; url: string }
  | CardApiFailure

// POST /billing/portal — mint a Customer Portal session (AC2). The body is an empty
// {} (AC8: the customer id is resolved server-side from the JWT userId, never the
// body). On res.ok, return the one-time portal URL.
export async function createPortalSession(
  deps: CardApiDeps,
  token: string,
): Promise<PortalSessionResult> {
  try {
    const res = await deps.fetch(`${deps.baseUrl}/billing/portal`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: '{}',
    })
    if (!res.ok) return { ok: false, code: parseErrorCode(await res.json().catch(() => ({}))) }
    const json = (await res.json().catch(() => ({}))) as { url?: unknown }
    if (typeof json.url !== 'string' || json.url === '') {
      // A 200 without a usable url (missing, non-string, or empty) is a malformed
      // body — map to a non-401 code so the refresh wrapper leaves it alone (mirror
      // getProfile's malformed-body skip). Empty string must be rejected here too:
      // it IS a string, so a bare typeof check would let it through and the worker
      // would open a blank tab (browser.tabs.create({ url: '' })).
      console.warn('[SayAgain] createPortalSession: malformed body — no usable url')
      // Same class as the two above: a 200 that does not match the contract
      // (`backend_contract_mismatch`, SRS §4.19). The url itself is never reported.
      deps.onContractMismatch?.()
      return { ok: false, code: 'internal' }
    }
    return { ok: true, url: json.url }
  } catch {
    return { ok: false, code: 'network_error' }
  }
}
