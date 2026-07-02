// Extension-internal auth message contract (NOT in shared/).
// Background worker is the sole owner of session tokens (NFR13, DD §4.1, §8).
import type { AuthSession } from '@say-again/shared'

export type AuthMessage =
  // content/auth-page → worker
  | { type: 'auth/session-established'; session: AuthSession }
  | { type: 'auth/signout' }
  // sidebar → worker: pull the sanitized session view (NEVER the tokens — AC10)
  | { type: 'auth/get-session' }
  // sidebar → worker: open the auth page. The sidebar runs in the content script,
  // which has NO access to browser.tabs — only the worker can open a tab (AC1/AC16).
  | { type: 'auth/open-auth-page' }
  // worker → content: a session changed asynchronously in the worker (an
  // involuntary sign-out, AC15). `reason: 'expired'` tells the sidebar to also
  // raise the non-blocking sign-in prompt. This is the ONLY worker→content push;
  // steady-state remains pull.
  | { type: 'auth/session-changed'; reason?: 'expired' }

export type AuthMessageResponse = { ok: true } | { ok: false; error: string }

// Sanitized session view returned by `auth/get-session` (AC10, NFR13). The
// access/refresh tokens NEVER leave the worker — the sidebar (page context) only
// needs whether a session exists, the email to display, and the free-vs-pro flag.
export type SessionView = { signedIn: boolean; email: string | null; isPro: boolean }

// Maps the worker-owned session to the sanitized view (AC10). Pure so the worker
// glue stays trivial and this is unit-testable (asserting NO token fields leak).
// Story 3.7 (AC9): isPro is now data-driven — derived from the cached profile's
// subscription_status (`active` → pro). The worker passes the cached value in;
// a signed-out caller, or a signed-in one with no cached profile yet, is free.
export function toSessionView(
  session: AuthSession | null,
  subscriptionStatus?: string,
): SessionView {
  return {
    signedIn: !!session,
    email: session?.user.email ?? null,
    isPro: !!session && subscriptionStatus === 'active',
  }
}
