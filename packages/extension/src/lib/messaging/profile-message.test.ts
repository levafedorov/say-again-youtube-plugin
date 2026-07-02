import { describe, it, expect } from 'vitest'
import { toProfileView } from './profile-message'
import type { AuthSession, GetProfileResponse } from '@say-again/shared'
import type { CachedProfile } from '../storage/profile-cache'

const SESSION: AuthSession = {
  accessToken: 'super-secret-access',
  refreshToken: 'super-secret-refresh',
  expiresAt: 1,
  user: { id: 'u1', email: 'u@example.com' },
}

const FRESH: GetProfileResponse = {
  native_language: 'ru',
  hover_to_pause: true,
  subscription_status: 'active',
  card_limit: null,
}

const CACHED: CachedProfile = {
  native_language: 'en',
  hover_to_pause: false,
  subscription_status: 'free',
  card_limit: 100,
}

describe('toProfileView (AC1/AC2/AC4)', () => {
  it('anonymous (no session) → local-only, always editable', () => {
    expect(toProfileView(null, null, null)).toEqual({
      signedIn: false,
      native_language: null,
      hover_to_pause: false,
      subscription_status: 'free',
      card_limit: null,
      editable: true,
    })
  })

  it('anonymous even if a cache/fresh is somehow present (precedence)', () => {
    expect(toProfileView(null, CACHED, FRESH).signedIn).toBe(false)
    expect(toProfileView(null, CACHED, FRESH).editable).toBe(true)
  })

  it('signed-in with a fresh profile → that view, editable (AC1)', () => {
    expect(toProfileView(SESSION, null, FRESH)).toEqual({
      signedIn: true,
      native_language: 'ru',
      hover_to_pause: true,
      subscription_status: 'active',
      card_limit: null,
      editable: true,
    })
  })

  it('fresh takes precedence over cache when both present', () => {
    const view = toProfileView(SESSION, CACHED, FRESH)
    expect(view.native_language).toBe('ru')
    expect(view.editable).toBe(true)
  })

  it('signed-in offline with a cache → cached view, read-only (AC2/AC4)', () => {
    expect(toProfileView(SESSION, CACHED, null)).toEqual({
      signedIn: true,
      native_language: 'en',
      hover_to_pause: false,
      subscription_status: 'free',
      card_limit: 100,
      editable: false,
    })
  })

  it('signed-in offline with no cache → signed-in defaults, read-only, never blank (AC2)', () => {
    expect(toProfileView(SESSION, null, null)).toEqual({
      signedIn: true,
      native_language: null,
      hover_to_pause: false,
      subscription_status: 'free',
      card_limit: null,
      editable: false,
    })
  })

  it('NEVER leaks the tokens', () => {
    const view = toProfileView(SESSION, CACHED, FRESH) as Record<string, unknown>
    expect(view).not.toHaveProperty('accessToken')
    expect(view).not.toHaveProperty('refreshToken')
    expect(JSON.stringify(view)).not.toContain('secret')
  })
})
