// Content-side auth message client (mirrors use-translation.ts). Wraps
// browser.runtime.sendMessage so the auth store never touches the messaging API
// directly and stays unit-testable. The worker owns the tokens (NFR13); these
// calls only pull the SANITIZED session view or ask the worker to sign out.
import type { AuthMessage, AuthMessageResponse, SessionView } from './auth-message'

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
