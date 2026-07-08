// Extension-internal billing message contract (Story 4.3). Mirrors
// upgrade-message.ts. A distinct concern from upgrade: this manages an EXISTING
// subscription via the Stripe Customer Portal. The item is pro-only (rendered only
// for authStore.isPro), so the caller is always already signed in — there is NO
// signed-out path (unlike upgrade/start's 'signed-out' reason).
export type BillingMessage =
  // sidebar → worker: open the Stripe Customer Portal (POST /billing/portal, then
  // open the returned one-time URL in a new tab).
  | { type: 'billing/manage' }

// Response to `billing/manage`.
//  - ok:true                     → the Customer Portal tab was opened (AC2).
//  - ok:false reason:'not_found' → POST /billing/portal returned 404 (no billing
//    account — a rare edge for a pro user: data drift / a cancel racing the click).
//    The sidebar shows a non-blocking notice and opens nothing (AC14).
//  - ok:false reason:'unavailable' → a transient backend/Stripe failure (503).
//  - ok:false reason:'error'     → an unexpected failure minting/opening the tab.
export type BillingManageResponse =
  | { ok: true }
  | { ok: false; reason: 'not_found' | 'unavailable' | 'error' }
