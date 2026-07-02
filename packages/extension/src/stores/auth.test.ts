import { describe, it, expect, beforeEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'

vi.mock('../lib/messaging/auth-client', () => ({
  getSessionView: vi.fn(),
  sendSignOut: vi.fn(() => Promise.resolve({ ok: true })),
}))

vi.mock('../lib/messaging/profile-client', () => ({
  getProfileView: vi.fn(),
  patchProfile: vi.fn(() => Promise.resolve({ ok: true })),
}))

import * as client from '../lib/messaging/auth-client'
import * as profileClient from '../lib/messaging/profile-client'
import { useAuthStore } from './auth'
import type { ProfileView } from '../lib/messaging/profile-message'

const SIGNED_OUT_PROFILE: ProfileView = {
  signedIn: false,
  native_language: null,
  hover_to_pause: false,
  subscription_status: 'free',
  card_limit: null,
  editable: true,
}

function proProfile(overrides: Partial<ProfileView> = {}): ProfileView {
  return {
    signedIn: true,
    native_language: 'ru',
    hover_to_pause: true,
    subscription_status: 'active',
    card_limit: null,
    editable: true,
    ...overrides,
  }
}

describe('auth store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    vi.mocked(profileClient.getProfileView).mockResolvedValue(SIGNED_OUT_PROFILE)
  })

  it('defaults to signed-out before refresh', () => {
    const store = useAuthStore()
    expect(store.signedIn).toBe(false)
    expect(store.email).toBeNull()
    expect(store.isPro).toBe(false)
    expect(store.subscriptionStatus).toBeNull()
    expect(store.cardLimit).toBeNull()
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

  it('refresh() populates subscriptionStatus + cardLimit from the profile view (AC1/AC10)', async () => {
    vi.mocked(client.getSessionView).mockResolvedValue({ signedIn: true, email: 'u@example.com', isPro: true })
    vi.mocked(profileClient.getProfileView).mockResolvedValue(proProfile())
    const store = useAuthStore()
    await store.refresh()
    expect(store.isPro).toBe(true)
    expect(store.subscriptionStatus).toBe('active')
    expect(store.cardLimit).toBeNull()
  })

  it('refresh() holds the free card_limit for a free profile (AC1/AC10)', async () => {
    vi.mocked(client.getSessionView).mockResolvedValue({ signedIn: true, email: 'u@example.com', isPro: false })
    vi.mocked(profileClient.getProfileView).mockResolvedValue(
      proProfile({ subscription_status: 'free', card_limit: 100 }),
    )
    const store = useAuthStore()
    await store.refresh()
    expect(store.subscriptionStatus).toBe('free')
    expect(store.cardLimit).toBe(100)
  })

  it('refresh() reflects a signed-out view — subscription/limit cleared to null', async () => {
    vi.mocked(client.getSessionView).mockResolvedValue({ signedIn: false, email: null, isPro: false })
    const store = useAuthStore()
    await store.refresh()
    expect(store.signedIn).toBe(false)
    expect(store.email).toBeNull()
    expect(store.subscriptionStatus).toBeNull()
    expect(store.cardLimit).toBeNull()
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
