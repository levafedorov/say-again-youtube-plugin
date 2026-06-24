import { describe, it, expect } from 'vitest'
import { generateKeyPair, SignJWT } from 'jose'
import type { KeyLike } from 'jose'
import { verifyJwt } from './require-auth.js'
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
