// JWT verification middleware (AC5, DD §5.2, A-17).
// This project uses asymmetric signing keys (JWKS) — see Story 3.1 Dev Agent Record.
// jose supports both JWKS and HS256 via the same jwtVerify API; JWKS is fetched
// and cached by createRemoteJWKSet (no per-request round-trip to Supabase Auth).
import { jwtVerify, createRemoteJWKSet } from 'jose'
import type { JWTVerifyGetKey } from 'jose'
import type { MiddlewareHandler } from 'hono'
import { unauthenticated, DomainError } from '../../services/errors.js'

// Exported for unit testing against a local keypair (no HTTP mock needed).
// Wraps all jose errors into DomainError so callers get a consistent type.
export async function verifyJwt(token: string, getKey: JWTVerifyGetKey): Promise<string> {
  try {
    const { payload } = await jwtVerify(token, getKey, { audience: 'authenticated' })
    if (!payload.sub) throw unauthenticated('Token missing subject claim.')
    return payload.sub
  } catch (err) {
    if (err instanceof DomainError) throw err
    throw unauthenticated('Invalid or expired token.', err)
  }
}

// Factory: create the JWKS keyset ONCE at startup and reuse across requests.
export function createRequireAuth(jwksUrl: string): MiddlewareHandler {
  const JWKS = createRemoteJWKSet(new URL(jwksUrl))

  return async (c, next) => {
    const authHeader = c.req.header('Authorization')
    if (!authHeader?.startsWith('Bearer ')) {
      throw unauthenticated('Missing or malformed Authorization header.')
    }
    const token = authHeader.slice(7)
    const userId = await verifyJwt(token, JWKS)
    c.set('userId', userId)
    await next()
  }
}
