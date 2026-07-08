// Content-side auth message client (mirrors use-translation.ts). Wraps
// browser.runtime.sendMessage so the auth store never touches the messaging API
// directly and stays unit-testable. The worker owns the tokens (NFR13); these
// calls only pull the SANITIZED session view or ask the worker to sign out.
import type { AuthMessage, AuthMessageResponse, SessionView } from './auth-message'
import type { UpgradeMessage, UpgradeStartResponse } from './upgrade-message'
import type { BillingMessage, BillingManageResponse } from './billing-message'

export async function getSessionView(): Promise<SessionView> {
  const msg: AuthMessage = { type: 'auth/get-session' }
  return (await browser.runtime.sendMessage(msg)) as SessionView
}

export async function sendSignOut(): Promise<AuthMessageResponse> {
  const msg: AuthMessage = { type: 'auth/signout' }
  return (await browser.runtime.sendMessage(msg)) as AuthMessageResponse
}

// Ask the worker to open the auth page in a new tab. The sidebar (content script)
// can't call browser.tabs itself, so this goes through the worker (AC1).
export async function openAuthPage(): Promise<AuthMessageResponse> {
  const msg: AuthMessage = { type: 'auth/open-auth-page' }
  return (await browser.runtime.sendMessage(msg)) as AuthMessageResponse
}

// Ask the worker to start the upgrade flow (Story 4.2, AC3/AC4). The worker owns
// the user id (NFR13), so it — not the sidebar — assembles the Payment Link with
// ?client_reference_id=<id> and opens the tab; signed-out routes through the auth
// page (the caller then holds a one-shot pendingUpgrade intent). Mirrors openAuthPage.
export async function startUpgrade(): Promise<UpgradeStartResponse> {
  const msg: UpgradeMessage = { type: 'upgrade/start' }
  return (await browser.runtime.sendMessage(msg)) as UpgradeStartResponse
}

// Ask the worker to open the Stripe Customer Portal (Story 4.3, AC2). The worker
// owns the session token (NFR13), so it — not the sidebar — POSTs /billing/portal
// and opens the returned one-time URL in a new tab. Pro-only (the item renders only
// for isPro), so there is no signed-out branch. Mirrors startUpgrade.
export async function manageSubscription(): Promise<BillingManageResponse> {
  const msg: BillingMessage = { type: 'billing/manage' }
  return (await browser.runtime.sendMessage(msg)) as BillingManageResponse
}
