// Session repository: background worker is the SOLE owner (NFR13, DD §4.1, §8).
// Only background.ts imports this — never the content script or auth page.
import { storage } from 'wxt/storage'
import type { AuthSession } from '@say-again/shared'

const sessionItem = storage.defineItem<AuthSession | null>('local:auth-session', {
  fallback: null,
})

export function getSession(): Promise<AuthSession | null> {
  return sessionItem.getValue()
}

export function setSession(session: AuthSession): Promise<void> {
  return sessionItem.setValue(session)
}

export function clearSession(): Promise<void> {
  return sessionItem.setValue(null)
}
