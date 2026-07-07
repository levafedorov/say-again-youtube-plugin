// Extension-internal upgrade message contract (Story 4.2). Mirrors auth-message.ts.
// The background worker is the sole owner of the session token / user id (NFR13),
// so the sidebar can NEVER assemble the Payment Link URL itself — it asks the
// worker, which reads session.user.id and appends ?client_reference_id=<id>.
export type UpgradeMessage =
  // sidebar → worker: start the upgrade flow (open the Payment Link tab, or route
  // through the auth page when signed out).
  | { type: 'upgrade/start' }
  // worker → content push: a cloud POST /cards was rejected by the free/anon
  // 100-card server backstop (limit_reached / 403). The sidebar surfaces a
  // non-blocking "cloud save blocked — upgrade to sync" notice (AC6/AC14). A
  // second worker→content push alongside auth/session-changed.
  | { type: 'cards/limit-reached' }

// Response to `upgrade/start`.
//  - ok:true                    → the Payment Link tab was opened (signed-in path, AC3).
//  - ok:false reason:'signed-out' → no session; the worker opened the auth page and
//    the sidebar must hold a one-shot pendingUpgrade intent to re-issue after
//    sign-in (AC4/AC11).
//  - ok:false reason:'unavailable' → STRIPE_PAYMENT_LINK is unset; open nothing and
//    surface a non-blocking error (AC12) — never a broken tab.
//  - ok:false reason:'error'    → an unexpected failure opening the tab.
export type UpgradeStartResponse =
  | { ok: true }
  | { ok: false; reason: 'signed-out' | 'unavailable' | 'error' }
