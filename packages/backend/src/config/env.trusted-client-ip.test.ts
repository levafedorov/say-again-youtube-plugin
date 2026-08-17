// DW-7 / DD-40 — the configuration half of the trusted client identity.
//
// Written from the batch journal's published interface, without reading `env.ts`:
//
//   interface BackendConfig {
//     /** DD-40. Absent => today's keying, unchanged. Lower-cased on read; blank => undefined. */
//     trustedClientIpHeader: string | undefined   // from TRUSTED_CLIENT_IP_HEADER
//   }
//
// CARRIED FORWARD to the interface the journal REVISED on 2026-08-12: the header is now
// half of a PAIR, and setting it alone is a boot failure rather than a weaker mode (A7,
// DD-40 rule 1). So every test below that configures the header configures the secret with
// it. Nothing else about these assertions changed. The A7/A8 coverage proper — the pair
// rules and the unparseable-name refusal — belongs to a separate author and is not here.
//
// A4 lives here as much as it lives in the middleware: "the switch is configuration,
// not a code path that has to be guessed at runtime" only holds if an unconfigured
// deploy still boots and still reports the variable as absent.
import { describe, it, expect } from 'vitest'
import { loadEnv } from './env.js'

const FULL_ENV = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: 'secret-key',
  SUPABASE_JWKS_URL: 'https://example.supabase.co/auth/v1/.well-known/jwks.json',
  GCP_PROJECT_ID: 'my-gcp-project',
  STRIPE_SECRET_KEY: 'sk_test_123',
  STRIPE_WEBHOOK_SECRET: 'whsec_test_123',
  STRIPE_PORTAL_RETURN_URL: 'https://www.youtube.com',
} satisfies NodeJS.ProcessEnv

// The other half of the pair. Present in every test that sets the header, because setting
// the header alone no longer describes any running service — it refuses to start.
const EDGE_SHARED_SECRET = 'b6f0c1a7e2d94f38a5c7e10b9d4f6a23'

describe('TRUSTED_CLIENT_IP_HEADER (DD-40)', () => {
  it('A4: a deploy that has never heard of the variable boots, with the header undefined', () => {
    const config = loadEnv({ ...FULL_ENV })
    expect(config.trustedClientIpHeader).toBeUndefined()
  })

  it('reads the header name when the variable is set', () => {
    const config = loadEnv({
      ...FULL_ENV,
      TRUSTED_CLIENT_IP_HEADER: 'x-say-again-client-ip',
      EDGE_SHARED_SECRET,
    })
    expect(config.trustedClientIpHeader).toBe('x-say-again-client-ip')
  })

  it('lower-cases the name on read, so the Worker and Cloud Run may disagree on case', () => {
    // The name is typed by hand into two places (DELIVERY.md §2.1 and the Cloud Run
    // variable). DD-40 names the disagreement outage; case must not be able to cause it.
    const config = loadEnv({
      ...FULL_ENV,
      TRUSTED_CLIENT_IP_HEADER: 'X-Say-Again-Client-IP',
      EDGE_SHARED_SECRET,
    })
    expect(config.trustedClientIpHeader).toBe('x-say-again-client-ip')
  })

  it('treats an empty variable as unset, not as a header named ""', () => {
    const config = loadEnv({ ...FULL_ENV, TRUSTED_CLIENT_IP_HEADER: '' })
    expect(config.trustedClientIpHeader).toBeUndefined()
  })

  it('treats a whitespace-only variable as unset', () => {
    // Otherwise "the variable is set but nothing matches it" — i.e. every real caller
    // collapsed into DIRECT_CLIENT_KEY, the outage DD-40 names — is reachable by a
    // stray keystroke in the Cloud Run console.
    const config = loadEnv({ ...FULL_ENV, TRUSTED_CLIENT_IP_HEADER: '   ' })
    expect(config.trustedClientIpHeader).toBeUndefined()
  })

  it('trims surrounding whitespace off a real name, for the same reason', () => {
    // A header name with a leading space matches no header at all, so an untrimmed value
    // is indistinguishable from the outage above — silent, total, and caused by a paste.
    const config = loadEnv({
      ...FULL_ENV,
      TRUSTED_CLIENT_IP_HEADER: '  x-say-again-client-ip  ',
      EDGE_SHARED_SECRET,
    })
    expect(config.trustedClientIpHeader).toBe('x-say-again-client-ip')
  })
})
