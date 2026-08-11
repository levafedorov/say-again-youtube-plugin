// JWT verification middleware (AC5, DD §5.2, A-17).
// This project uses asymmetric signing keys (JWKS) — see Story 3.1 Dev Agent Record.
// jose supports both JWKS and HS256 via the same jwtVerify API; JWKS is fetched
// and cached by createRemoteJWKSet (no per-request round-trip to Supabase Auth).
import { jwtVerify, createRemoteJWKSet } from 'jose'
import type { JWTVerifyGetKey } from 'jose'
import { createMiddleware } from 'hono/factory'
import type { MiddlewareHandler } from 'hono'
import { unauthenticated, DomainError } from '../../services/errors.js'

/**
 * What this middleware puts into the Hono context, declared ONCE.
 *
 * The writer (`createRequireAuth` below) and every reader (`cards`, `profile`) import
 * this same type, so `c.set('userId', …)` and `c.get('userId')` are checked against a
 * single declaration instead of each route restating an identical local `Variables`
 * shape and then casting the read back to `string` to compensate.
 */
export type AuthVariables = { userId: string }

/** The type of the gate `app.ts` injects into the authenticated route groups. */
export type RequireAuth = MiddlewareHandler<{ Variables: AuthVariables }>

/**
 * The signature algorithms a Supabase access token is allowed to carry.
 *
 * WHY THIS IS PINNED AT ALL. jose's own documentation for the option: "A list of
 * accepted JWS 'alg' (Algorithm) Header Parameter values. By default all 'alg' values
 * applicable for the used key/secret are allowed." So without it, the accepted set is
 * whatever the key the JWKS hands back happens to support — the guarantee lives in
 * jose's key-selection internals rather than in anything this file states. Residual risk
 * today is genuinely low, because a JWKS only ever yields asymmetric PUBLIC keys and an
 * HS256 header can therefore never be satisfied by one; the point of the two literals is
 * to make that a property of this module instead of an emergent one.
 *
 * WHY EXACTLY THESE TWO, AND NOT JUST THE ONE WE SERVE TODAY. Both Supabase projects
 * currently publish a single ES256 key — read from the live JWKS of the production
 * project (one key: `"alg":"ES256"`, `"kty":"EC"`) and of the development project
 * (likewise ES256/EC). But Supabase's signing-keys guide offers ES256 (P-256) and RS256
 * (RSA 2048) as the two available asymmetric choices, and the project's own OpenID
 * discovery document advertises `["RS256","HS256","ES256"]`. A project can be rotated
 * onto an RSA key with no code change here, so pinning ES256 alone would turn that
 * rotation into a total lockout. BOTH asymmetric algorithms are accepted; only HS256 is
 * excluded — the symmetric legacy one, which is the confusion vector and which a
 * JWKS-verifying deploy cannot use anyway, since the legacy secret is never published to
 * the JWKS. The guard therefore cannot reject anyone the JWKS would have let in.
 *
 * ONE FUTURE ROTATION WOULD NEED THIS LINE EDITED: Supabase lists Ed25519 / `EdDSA` as
 * "coming soon". If this project is ever moved onto an Ed25519 signing key, add `EdDSA`
 * here in the same change — otherwise every user is locked out at the moment of rotation.
 */
const ACCEPTED_JWT_ALGORITHMS = ['ES256', 'RS256']

/**
 * Supabase serves its keys at `<issuer>/.well-known/jwks.json`, so the `iss` claim to
 * expect is the configured JWKS URL with that suffix removed.
 *
 * Verified against the project's own discovery document, which reports the pair
 * `issuer: "https://<ref>.supabase.co/auth/v1"` and
 * `jwks_uri: "https://<ref>.supabase.co/auth/v1/.well-known/jwks.json"`.
 *
 * DERIVED FROM THE JWKS URL RATHER THAN FROM `SUPABASE_URL` deliberately. Both are
 * separate operator-set variables, so the two spellings can drift apart; the issuer that
 * matters is the one belonging to the keyset that will actually check the signature, and
 * taking it from the same string guarantees the check and the keyset agree by
 * construction. It also keeps the wiring in `index.ts` unchanged.
 *
 * Returns `undefined` — meaning "do not pin the issuer" — when the configured URL does
 * not have the expected shape. A guess at the issuer would reject every real token and
 * lock out every user; declining to pin only leaves us where this code already was.
 */
const JWKS_WELL_KNOWN_SUFFIX = '/.well-known/jwks.json'

export function issuerFromJwksUrl(jwksUrl: string): string | undefined {
  let url: URL
  try {
    url = new URL(jwksUrl)
  } catch {
    return undefined
  }
  if (!url.pathname.endsWith(JWKS_WELL_KNOWN_SUFFIX)) return undefined
  return `${url.origin}${url.pathname.slice(0, -JWKS_WELL_KNOWN_SUFFIX.length)}`
}

// Exported for unit testing against a local keypair (no HTTP mock needed).
// Wraps all jose errors into DomainError so callers get a consistent type.
export async function verifyJwt(
  token: string,
  getKey: JWTVerifyGetKey,
  issuer?: string,
): Promise<string> {
  try {
    const { payload } = await jwtVerify(token, getKey, {
      audience: 'authenticated',
      algorithms: ACCEPTED_JWT_ALGORITHMS,
      // Spread rather than passed as `issuer: undefined`: jose treats a present
      // `issuer` key as a claim to check. The parameter is optional so this helper
      // stays drivable from a test that only cares about signature/audience/expiry;
      // every production path runs through `createRequireAuth`, which always supplies
      // it when the configured JWKS URL yields one.
      ...(issuer === undefined ? {} : { issuer }),
    })
    if (!payload.sub) throw unauthenticated('Token missing subject claim.')
    return payload.sub
  } catch (err) {
    if (err instanceof DomainError) throw err
    throw unauthenticated('Invalid or expired token.', err)
  }
}

// Factory: create the JWKS keyset ONCE at startup and reuse across requests.
export function createRequireAuth(jwksUrl: string): RequireAuth {
  const JWKS = createRemoteJWKSet(new URL(jwksUrl))
  const issuer = issuerFromJwksUrl(jwksUrl)
  if (issuer === undefined) {
    // Not fatal (see `issuerFromJwksUrl`), but it must not be silent: the deploy is
    // running with one fewer check than it is supposed to have, and nothing else says so.
    console.warn(
      `[auth] SUPABASE_JWKS_URL ("${jwksUrl}") does not end in ${JWKS_WELL_KNOWN_SUFFIX}; ` +
        'the token issuer claim will not be verified.',
    )
  }

  return createMiddleware<{ Variables: AuthVariables }>(async (c, next) => {
    const authHeader = c.req.header('Authorization')
    if (!authHeader?.startsWith('Bearer ')) {
      throw unauthenticated('Missing or malformed Authorization header.')
    }
    const token = authHeader.slice(7)
    const userId = await verifyJwt(token, JWKS, issuer)
    c.set('userId', userId)
    await next()
  })
}
