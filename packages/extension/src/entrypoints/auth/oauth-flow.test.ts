import { describe, it, expect } from 'vitest'
import { parseOAuthCallback, OAuthError } from './oauth-flow'

function makeJwt(payload: Record<string, unknown>): string {
  const toB64url = (s: string) =>
    btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
  const header = toB64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const body = toB64url(JSON.stringify(payload))
  return `${header}.${body}.fakesig`
}

function makeRedirect(params: Record<string, string>): string {
  const fragment = new URLSearchParams(params).toString()
  return `https://example.chromiumapp.org/#${fragment}`
}

const MOCK_JWT = makeJwt({ sub: 'user-uuid-abc', email: 'google@example.com', exp: 9999999999 })

describe('parseOAuthCallback — success', () => {
  it('extracts tokens and user from a valid implicit-flow fragment', () => {
    const url = makeRedirect({
      access_token: MOCK_JWT,
      refresh_token: 'refresh-xyz',
      expires_at: '9999999999',
      expires_in: '3600',
      token_type: 'bearer',
    })
    const session = parseOAuthCallback(url)
    expect(session.accessToken).toBe(MOCK_JWT)
    expect(session.refreshToken).toBe('refresh-xyz')
    expect(session.expiresAt).toBe(9999999999)
    expect(session.user.id).toBe('user-uuid-abc')
    expect(session.user.email).toBe('google@example.com')
  })

  it('falls back to expires_in when expires_at is absent', () => {
    const before = Math.floor(Date.now() / 1000)
    const url = makeRedirect({
      access_token: MOCK_JWT,
      refresh_token: 'refresh-xyz',
      expires_in: '3600',
    })
    const session = parseOAuthCallback(url)
    const after = Math.floor(Date.now() / 1000)
    expect(session.expiresAt).toBeGreaterThanOrEqual(before + 3600)
    expect(session.expiresAt).toBeLessThanOrEqual(after + 3600)
  })
})

describe('parseOAuthCallback — error fragment', () => {
  it('throws OAuthError when fragment carries error=access_denied', () => {
    const url = makeRedirect({
      error: 'access_denied',
      error_description: 'User cancelled the flow.',
    })
    try {
      parseOAuthCallback(url)
      expect.fail('should have thrown')
    } catch (e) {
      expect(e).toBeInstanceOf(OAuthError)
      expect((e as OAuthError).code).toBe('access_denied')
      expect((e as OAuthError).message).toContain('cancelled')
    }
  })
})

describe('parseOAuthCallback — missing tokens', () => {
  it('throws OAuthError when access_token is absent', () => {
    const url = makeRedirect({ refresh_token: 'refresh-xyz', expires_in: '3600' })
    expect(() => parseOAuthCallback(url)).toThrow(OAuthError)
  })

  it('throws OAuthError when refresh_token is absent', () => {
    const url = makeRedirect({ access_token: MOCK_JWT, expires_in: '3600' })
    expect(() => parseOAuthCallback(url)).toThrow(OAuthError)
  })
})

describe('parseOAuthCallback — malformed JWT', () => {
  it('throws OAuthError for a token with wrong number of segments', () => {
    const url = makeRedirect({
      access_token: 'notajwt',
      refresh_token: 'refresh-xyz',
      expires_in: '3600',
    })
    expect(() => parseOAuthCallback(url)).toThrow(OAuthError)
  })

  it('throws OAuthError when JWT payload is not valid base64url JSON', () => {
    const url = makeRedirect({
      access_token: 'header.!!!notbase64.sig',
      refresh_token: 'refresh-xyz',
      expires_in: '3600',
    })
    expect(() => parseOAuthCallback(url)).toThrow(OAuthError)
  })
})

describe('parseOAuthCallback — invalid redirect URL', () => {
  it('throws OAuthError for an empty redirect string', () => {
    expect(() => parseOAuthCallback('')).toThrow(OAuthError)
  })

  it('throws OAuthError for a non-URL redirect string', () => {
    expect(() => parseOAuthCallback('not-a-url')).toThrow(OAuthError)
  })
})
