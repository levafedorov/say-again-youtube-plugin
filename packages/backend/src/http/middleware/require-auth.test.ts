import { describe, it, expect } from 'vitest'
import { generateKeyPair, SignJWT } from 'jose'
import type { KeyLike } from 'jose'
import { verifyJwt, issuerFromJwksUrl } from './require-auth.js'
import { DomainError } from '../../services/errors.js'

// Generate a local EC keypair for tests — no JWKS HTTP fetch needed.
async function makeTestKeys() {
  const { privateKey, publicKey } = await generateKeyPair('ES256')
  // Provide the public key as a plain static function (satisfies JWTVerifyGetKey).
  const getKey = async () => publicKey as KeyLike
  return { privateKey, getKey }
}

async function signToken(
  privateKey: KeyLike,
  claims: Record<string, unknown>,
): Promise<string> {
  let builder = new SignJWT(claims as Record<string, unknown>)
    .setProtectedHeader({ alg: 'ES256' })
    .setIssuedAt()
  if (claims.exp === undefined) {
    builder = builder.setExpirationTime('1h')
  }
  return builder.sign(privateKey)
}

describe('verifyJwt', () => {
  it('AC5: accepts a valid token with correct audience and returns sub', async () => {
    const { privateKey, getKey } = await makeTestKeys()
    const token = await signToken(privateKey, {
      sub: 'user-uuid-123',
      aud: 'authenticated',
    })
    const userId = await verifyJwt(token, getKey)
    expect(userId).toBe('user-uuid-123')
  })

  it('AC5: rejects a token with wrong audience', async () => {
    const { privateKey, getKey } = await makeTestKeys()
    const token = await signToken(privateKey, {
      sub: 'user-uuid-123',
      aud: 'service_role',
    })
    await expect(verifyJwt(token, getKey)).rejects.toBeInstanceOf(DomainError)
  })

  it('AC5: rejects an expired token', async () => {
    const { privateKey, getKey } = await makeTestKeys()
    const expiredToken = await new SignJWT({ sub: 'user-123', aud: 'authenticated' })
      .setProtectedHeader({ alg: 'ES256' })
      .setIssuedAt()
      .setExpirationTime('-1s')
      .sign(privateKey)
    await expect(verifyJwt(expiredToken, getKey)).rejects.toBeInstanceOf(DomainError)
  })

  it('AC5: rejects a token with tampered signature', async () => {
    const { privateKey, getKey } = await makeTestKeys()
    const token = await signToken(privateKey, {
      sub: 'user-123',
      aud: 'authenticated',
    })
    // Corrupt the signature (last 10 chars)
    const tampered = token.slice(0, -10) + 'AAAAAAAAAA'
    await expect(verifyJwt(tampered, getKey)).rejects.toBeInstanceOf(DomainError)
  })

  it('AC5: rejects completely garbage input', async () => {
    const { getKey } = await makeTestKeys()
    await expect(verifyJwt('not.a.token', getKey)).rejects.toBeInstanceOf(DomainError)
  })
})

// ---------------------------------------------------------------------------
// The two guarantees added when the jose call was brought in line with jose's own
// documented usage: pin the algorithm set, pin the issuer.
// ---------------------------------------------------------------------------

const ISSUER = 'https://ref.supabase.co/auth/v1'

describe('verifyJwt — pinned algorithms', () => {
  it('still accepts ES256, which is what both Supabase projects actually sign with', async () => {
    const { privateKey, getKey } = await makeTestKeys()
    const token = await signToken(privateKey, { sub: 'u1', aud: 'authenticated' })
    await expect(verifyJwt(token, getKey)).resolves.toBe('u1')
  })

  it('also accepts RS256, so a project rotated onto an RSA signing key still works', async () => {
    const { privateKey, publicKey } = await generateKeyPair('RS256')
    const token = await new SignJWT({ sub: 'u2', aud: 'authenticated' })
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(privateKey)
    await expect(verifyJwt(token, async () => publicKey as KeyLike)).resolves.toBe('u2')
  })

  it('rejects an algorithm outside the pinned set even when the key verifies it', async () => {
    // EdDSA is a perfectly valid signature that jose could check against this key —
    // it is refused solely because the `algorithms` list does not name it. That is
    // what proves the pin bites rather than being decorative.
    const { privateKey, publicKey } = await generateKeyPair('EdDSA')
    const token = await new SignJWT({ sub: 'u3', aud: 'authenticated' })
      .setProtectedHeader({ alg: 'EdDSA' })
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(privateKey)
    await expect(
      verifyJwt(token, async () => publicKey as KeyLike),
    ).rejects.toBeInstanceOf(DomainError)
  })
})

describe('verifyJwt — pinned issuer', () => {
  it('accepts a token carrying the expected iss', async () => {
    const { privateKey, getKey } = await makeTestKeys()
    const token = await signToken(privateKey, {
      sub: 'u1',
      aud: 'authenticated',
      iss: ISSUER,
    })
    await expect(verifyJwt(token, getKey, ISSUER)).resolves.toBe('u1')
  })

  it('rejects a correctly signed token minted by a different issuer', async () => {
    const { privateKey, getKey } = await makeTestKeys()
    const token = await signToken(privateKey, {
      sub: 'u1',
      aud: 'authenticated',
      iss: 'https://someone-else.supabase.co/auth/v1',
    })
    await expect(verifyJwt(token, getKey, ISSUER)).rejects.toBeInstanceOf(DomainError)
  })

  it('rejects a token with no iss at all once an issuer is pinned', async () => {
    const { privateKey, getKey } = await makeTestKeys()
    const token = await signToken(privateKey, { sub: 'u1', aud: 'authenticated' })
    await expect(verifyJwt(token, getKey, ISSUER)).rejects.toBeInstanceOf(DomainError)
  })
})

describe('issuerFromJwksUrl', () => {
  it('derives the Supabase issuer from the configured JWKS URL', () => {
    expect(
      issuerFromJwksUrl('https://ref.supabase.co/auth/v1/.well-known/jwks.json'),
    ).toBe('https://ref.supabase.co/auth/v1')
  })

  it('returns undefined rather than guessing when the URL has an unexpected shape', () => {
    // Declining to pin leaves us exactly where the code already was; a guessed issuer
    // would reject every real token and lock out every user of that deploy.
    expect(issuerFromJwksUrl('https://ref.supabase.co/keys')).toBeUndefined()
    expect(issuerFromJwksUrl('not-a-url')).toBeUndefined()
  })
})
