import { describe, it, expect } from 'vitest'
import { toSessionView } from './auth-message'
import type { AuthSession } from '@say-again/shared'

const SESSION: AuthSession = {
  accessToken: 'super-secret-access',
  refreshToken: 'super-secret-refresh',
  expiresAt: 1,
  user: { id: 'u1', email: 'u@example.com' },
}

describe('toSessionView (AC10, NFR13, AC9)', () => {
  it('is free (isPro:false) for a signed-in session with no subscription passed', () => {
    expect(toSessionView(SESSION)).toEqual({ signedIn: true, email: 'u@example.com', isPro: false })
  })

  it('is pro (isPro:true) for a signed-in session with subscription_status=active (AC9)', () => {
    expect(toSessionView(SESSION, 'active')).toEqual({
      signedIn: true,
      email: 'u@example.com',
      isPro: true,
    })
  })

  it('is free for a non-active subscription (AC9)', () => {
    expect(toSessionView(SESSION, 'free').isPro).toBe(false)
    expect(toSessionView(SESSION, 'canceled').isPro).toBe(false)
  })

  it('returns signed-out for a null session — never pro even if active is passed', () => {
    expect(toSessionView(null)).toEqual({ signedIn: false, email: null, isPro: false })
    expect(toSessionView(null, 'active').isPro).toBe(false)
  })

  it('NEVER leaks the tokens — no accessToken/refreshToken fields', () => {
    const view = toSessionView(SESSION, 'active') as Record<string, unknown>
    expect(view).not.toHaveProperty('accessToken')
    expect(view).not.toHaveProperty('refreshToken')
    expect(JSON.stringify(view)).not.toContain('secret')
  })
})
