// Pure, unit-testable OAuth callback parser (no DOM, no browser APIs).
// Parses the implicit-flow redirect fragment → AuthSession (AC2, AC6, DD §5.3).
import type { AuthSession } from '@say-again/shared'

export class OAuthError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'OAuthError'
  }
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  const parts = token.split('.')
  if (parts.length !== 3) throw new OAuthError('malformed_token', 'Access token is not a valid JWT.')
  try {
    // base64url → base64 → JSON
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/')
    const json = atob(base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '='))
    return JSON.parse(json) as Record<string, unknown>
  } catch (e) {
    throw new OAuthError('malformed_token', `Failed to decode access token payload: ${e instanceof Error ? e.message : String(e)}`)
  }
}

export function parseOAuthCallback(redirectUrl: string): AuthSession {
  let url: URL
  try {
    url = new URL(redirectUrl)
  } catch {
    throw new OAuthError('invalid_redirect', 'OAuth redirect URL is invalid.')
  }

  // Fragment may have error (OAuth provider declined or user cancelled).
  const params = new URLSearchParams(url.hash.slice(1))

  const oauthError = params.get('error')
  if (oauthError) {
    const description = params.get('error_description') ?? oauthError
    throw new OAuthError(oauthError, description)
  }

  const accessToken = params.get('access_token')
  const refreshToken = params.get('refresh_token')
  if (!accessToken || !refreshToken) {
    throw new OAuthError('missing_tokens', 'OAuth redirect did not contain session tokens.')
  }

  const numAt = params.get('expires_at') !== null ? Number(params.get('expires_at')) : NaN
  const numIn = params.get('expires_in') !== null ? Number(params.get('expires_in')) : NaN
  const resolvedExpiresAt = Number.isFinite(numAt) && numAt > 0
    ? numAt
    : Math.floor(Date.now() / 1000) + (Number.isFinite(numIn) && numIn > 0 ? numIn : 3600)

  const payload = decodeJwtPayload(accessToken)
  const userId = typeof payload.sub === 'string' ? payload.sub : ''
  const email = typeof payload.email === 'string' ? payload.email : ''

  if (!userId) throw new OAuthError('malformed_token', 'Access token missing user id (sub).')
  if (!email) throw new OAuthError('malformed_token', 'Access token missing email claim.')

  return { accessToken, refreshToken, expiresAt: resolvedExpiresAt, user: { id: userId, email } }
}
