import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

vi.mock('../lib/messaging/auth-client', () => ({
  getSessionView: vi.fn(),
  sendSignOut: vi.fn(() => Promise.resolve({ ok: true })),
}))

import * as client from '../lib/messaging/auth-client'
import { useAuthStore } from './auth'

describe('auth store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('defaults to signed-out before refresh', () => {
    const store = useAuthStore()
    expect(store.signedIn).toBe(false)
    expect(store.email).toBeNull()
    expect(store.isPro).toBe(false)
    expect(store.sessionLostPrompt).toBe(false)
  })

  it('refresh() populates signedIn/email/isPro from the client (AC2)', async () => {
    vi.mocked(client.getSessionView).mockResolvedValue({ signedIn: true, email: 'u@example.com', isPro: false })
    const store = useAuthStore()
    await store.refresh()
    expect(store.signedIn).toBe(true)
    expect(store.email).toBe('u@example.com')
    expect(store.isPro).toBe(false)
  })

  it('refresh() reflects a signed-out view', async () => {
    vi.mocked(client.getSessionView).mockResolvedValue({ signedIn: false, email: null, isPro: false })
    const store = useAuthStore()
    await store.refresh()
    expect(store.signedIn).toBe(false)
    expect(store.email).toBeNull()
  })

  it('refresh() clears a lingering sign-in prompt once signed in again', async () => {
    vi.mocked(client.getSessionView).mockResolvedValue({ signedIn: true, email: 'u@example.com', isPro: false })
    const store = useAuthStore()
    store.showSignInPrompt()
    expect(store.sessionLostPrompt).toBe(true)
    await store.refresh()
    expect(store.sessionLostPrompt).toBe(false)
  })

  it('signOut() sends the signout message then re-pulls (AC4)', async () => {
    vi.mocked(client.getSessionView).mockResolvedValue({ signedIn: false, email: null, isPro: false })
    const store = useAuthStore()
    await store.signOut()
    expect(client.sendSignOut).toHaveBeenCalledOnce()
    expect(client.getSessionView).toHaveBeenCalledOnce()
    expect(store.signedIn).toBe(false)
  })

  it('showSignInPrompt()/dismissPrompt() toggle the prompt (AC15)', () => {
    const store = useAuthStore()
    store.showSignInPrompt()
    expect(store.sessionLostPrompt).toBe(true)
    store.dismissPrompt()
    expect(store.sessionLostPrompt).toBe(false)
  })
})
