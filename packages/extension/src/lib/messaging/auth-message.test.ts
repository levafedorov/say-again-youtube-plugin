import { describe, it, expect } from 'vitest'
import { toSessionView } from './auth-message'
import type { AuthSession } from '@say-again/shared'

const SESSION: AuthSession = {
  accessToken: 'super-secret-access',
  refreshToken: 'super-secret-refresh',
  expiresAt: 1,
  user: { id: 'u1', email: 'u@example.com' },
}

describe('toSessionView (AC10, NFR13)', () => {
  it('returns the sanitized shape for a signed-in session', () => {
    expect(toSessionView(SESSION)).toEqual({ signedIn: true, email: 'u@example.com', isPro: false })
  })

  it('returns signed-out for a null session', () => {
    expect(toSessionView(null)).toEqual({ signedIn: false, email: null, isPro: false })
  })

  it('NEVER leaks the tokens — no accessToken/refreshToken fields', () => {
    const view = toSessionView(SESSION) as Record<string, unknown>
    expect(view).not.toHaveProperty('accessToken')
    expect(view).not.toHaveProperty('refreshToken')
    expect(JSON.stringify(view)).not.toContain('secret')
  })
})
