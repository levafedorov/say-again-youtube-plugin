// ---------------------------------------------------------------------------
// A8 — an unusable configuration stops the service STARTING; it does not fail
// once per request.
//
// Written from the batch journal's acceptance (item 1, A8) and the revised
// "Public interface" block, and from DD-40 rule 1 as amended. The implementation
// lives on another branch and was deliberately NOT read (DEV_RULES §13.6).
//
// Two rules, both about the boot:
//   1. A value that is not a legal HTTP header name is refused at load. The
//      damage it does when it is NOT refused is measured in
//      `src/http/invalid-header-name-damage.test.ts`, beside this file.
//   2. The two variables are ONE setting. Either one alone is a boot failure —
//      not a weaker mode. A half-configured state that trusts an unauthenticated
//      header is precisely the defect the amendment removes, so it is made
//      unreachable rather than documented.
//
// Absent (both, or blank) still means the documented default: today's keying,
// unchanged. That is A4, and it is asserted here only as the floor these throws
// must not break.
// ---------------------------------------------------------------------------
import { describe, it, expect } from 'vitest'
import { loadEnv, EnvValidationError, type BackendConfig } from './env.js'

const FULL_ENV = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: 'secret-key',
  SUPABASE_JWKS_URL: 'https://example.supabase.co/auth/v1/.well-known/jwks.json',
  GCP_PROJECT_ID: 'my-gcp-project',
  STRIPE_SECRET_KEY: 'sk_test_123',
  STRIPE_WEBHOOK_SECRET: 'whsec_test_123',
  STRIPE_PORTAL_RETURN_URL: 'https://www.youtube.com',
} satisfies NodeJS.ProcessEnv

// The two fields the journal's "Public interface" block specifies. Declared here
// rather than assumed onto BackendConfig so this file states the contract it
// tests, and so a missing field fails an assertion with a readable value.
type EdgeConfig = {
  trustedClientIpHeader: string | undefined
  edgeSharedSecret: string | undefined
}

function load(extra: Record<string, string>): BackendConfig & Partial<EdgeConfig> {
  return loadEnv({ ...FULL_ENV, ...extra }) as BackendConfig & Partial<EdgeConfig>
}

const A_REAL_SECRET = '5f2b9c1d8e4a7306b1c5d9e2f4a68b0c'

// The two operator slips A8 names by hand. Both are things a person actually
// does in the Cloud Run "environment variables" form.
const PASTED_WHOLE_LINE = 'TRUSTED_CLIENT_IP_HEADER=x-sa-client-ip'
const SPACES_FOR_HYPHENS = 'x sa client ip'

describe('A8 — the pair, configured correctly', () => {
  it('reads both halves and lower-cases the header name', () => {
    const config = load({
      TRUSTED_CLIENT_IP_HEADER: '  X-SA-Client-IP  ',
      EDGE_SHARED_SECRET: A_REAL_SECRET,
    })
    expect(config.trustedClientIpHeader).toBe('x-sa-client-ip')
    expect(config.edgeSharedSecret).toBe(A_REAL_SECRET)
  })
})

describe('A8 — a value that is not a legal HTTP header name refuses the boot', () => {
  it('refuses the whole NAME=value line pasted into the value field', () => {
    expect(() =>
      load({
        TRUSTED_CLIENT_IP_HEADER: PASTED_WHOLE_LINE,
        EDGE_SHARED_SECRET: A_REAL_SECRET,
      }),
    ).toThrow(/TRUSTED_CLIENT_IP_HEADER/)
  })

  it('refuses a header name written with spaces instead of hyphens', () => {
    expect(() =>
      load({
        TRUSTED_CLIENT_IP_HEADER: SPACES_FOR_HYPHENS,
        EDGE_SHARED_SECRET: A_REAL_SECRET,
      }),
    ).toThrow(/TRUSTED_CLIENT_IP_HEADER/)
  })

  // Separated from the two above so a disagreement about the error TYPE shows up
  // as one narrow failure instead of hiding the behaviour. The type is this
  // file's own established convention for "present but unusable" (PORT,
  // TRANSLATE_DAILY_CHAR_BUDGET, STRIPE_PORTAL_RETURN_URL all throw it).
  it('refuses it with the loader\'s own typed startup error', () => {
    expect(() =>
      load({ TRUSTED_CLIENT_IP_HEADER: SPACES_FOR_HYPHENS, EDGE_SHARED_SECRET: A_REAL_SECRET }),
    ).toThrow(EnvValidationError)
  })
})

describe('A8 — the two variables are one setting, and half of it is a boot failure', () => {
  it('refuses to start with the header name but no shared secret', () => {
    expect(() => load({ TRUSTED_CLIENT_IP_HEADER: 'x-sa-client-ip' })).toThrow(
      /EDGE_SHARED_SECRET/,
    )
  })

  it('refuses to start with the shared secret but no header name', () => {
    // The mirror case is a boot failure BY DESIGN: a secret nothing reads is a
    // deploy that believes it is protected and is not.
    expect(() => load({ EDGE_SHARED_SECRET: A_REAL_SECRET })).toThrow(
      /TRUSTED_CLIENT_IP_HEADER/,
    )
  })

  it('treats a whitespace-only secret as no secret, and refuses to start', () => {
    expect(() =>
      load({ TRUSTED_CLIENT_IP_HEADER: 'x-sa-client-ip', EDGE_SHARED_SECRET: '   ' }),
    ).toThrow(/EDGE_SHARED_SECRET/)
  })

  it('treats a whitespace-only header name as no header name, and refuses to start', () => {
    expect(() =>
      load({ TRUSTED_CLIENT_IP_HEADER: '  ', EDGE_SHARED_SECRET: A_REAL_SECRET }),
    ).toThrow(/TRUSTED_CLIENT_IP_HEADER/)
  })
})

// The wrong-but-legal names the loader CAN decide. Added after this file's author
// finished, as a criterion Lev added on the second return (2026-08-14) and WIDENED on the
// integration review the same day — hence they are here rather than in the blind set
// proper. Spelled literally, on this suite's convention for the edge key header (see
// src/http/invalid-header-name-damage.test.ts): the names are fixed public interface, not
// configuration, so a test may state them.
const EDGE_KEY_HEADER = 'x-sa-edge-key'

describe('A8 — the identity variable may not be set to the secret\'s own header', () => {
  // The user-visible stake: if this boots, every request that comes through our edge keys
  // on the SECRET's value — one value for the whole world — so all users share a single
  // counter and the throttle refuses everybody at once. A legal token passes the
  // header-name check, so nothing else in this loader would stop it.
  it('refuses to start when TRUSTED_CLIENT_IP_HEADER names the edge key header', () => {
    expect(() =>
      load({ TRUSTED_CLIENT_IP_HEADER: EDGE_KEY_HEADER, EDGE_SHARED_SECRET: A_REAL_SECRET }),
    ).toThrow(EnvValidationError)
  })

  it('says in the message which variable is wrong and that the name belongs to the secret', () => {
    expect(() =>
      load({ TRUSTED_CLIENT_IP_HEADER: EDGE_KEY_HEADER, EDGE_SHARED_SECRET: A_REAL_SECRET }),
    ).toThrow(/TRUSTED_CLIENT_IP_HEADER.*x-sa-edge-key/s)
  })

  it('refuses it however it is cased or padded — header names are case-insensitive', () => {
    expect(() =>
      load({ TRUSTED_CLIENT_IP_HEADER: '  X-SA-Edge-Key  ', EDGE_SHARED_SECRET: A_REAL_SECRET }),
    ).toThrow(EnvValidationError)
  })

  it('still accepts a normal identity header name — the check is a closed set, not a pattern', () => {
    const config = load({
      TRUSTED_CLIENT_IP_HEADER: 'x-sa-client-ip',
      EDGE_SHARED_SECRET: A_REAL_SECRET,
    })
    expect(config.trustedClientIpHeader).toBe('x-sa-client-ip')
  })

  it('names the header the Worker really stamps as the value to use, not an invented one', () => {
    // The message's whole job is to end the operator's confusion in one read. A name our
    // Worker has never set would send them from one legal-but-wrong value to another.
    expect(() =>
      load({ TRUSTED_CLIENT_IP_HEADER: EDGE_KEY_HEADER, EDGE_SHARED_SECRET: A_REAL_SECRET }),
    ).toThrow(/x-sa-client-ip/s)
  })
})

// The quiet half of the same check, and the worse one. The edge-key case above fails
// LOUDLY — everyone shares one counter, sign-in dies, someone notices. These fail
// SILENTLY: the service boots green, health, sign-in, translation and payment all work,
// the console field looks correctly filled, and the limiter binds nobody, because the
// counter key is a string the caller writes and can change on every request. That is DW-7
// reopened by configuration alone. `x-forwarded-for` is the one an operator reaches for
// first — the variable is literally called "trusted client IP header", and Cloudflare only
// APPENDS to the caller's own value rather than replacing it.
const CALLER_WRITABLE_HEADERS = [
  'x-forwarded-for',
  'forwarded',
  'x-real-ip',
  'cf-connecting-ip',
  'true-client-ip',
]

describe('A8 — the identity variable may not name a header the caller can write', () => {
  it.each(CALLER_WRITABLE_HEADERS)('refuses to start when it is set to %s', (name) => {
    expect(() =>
      load({ TRUSTED_CLIENT_IP_HEADER: name, EDGE_SHARED_SECRET: A_REAL_SECRET }),
    ).toThrow(EnvValidationError)
  })

  it('refuses x-forwarded-for — the obvious wrong answer, and the exact DW-7 hole', () => {
    expect(() =>
      load({ TRUSTED_CLIENT_IP_HEADER: 'x-forwarded-for', EDGE_SHARED_SECRET: A_REAL_SECRET }),
    ).toThrow(EnvValidationError)
  })

  it('refuses cf-connecting-ip — DD-40 records that a client value is nowhere promised to be overwritten', () => {
    expect(() =>
      load({ TRUSTED_CLIENT_IP_HEADER: 'cf-connecting-ip', EDGE_SHARED_SECRET: A_REAL_SECRET }),
    ).toThrow(EnvValidationError)
  })

  it('refuses them however they are cased or padded — header names are case-insensitive', () => {
    expect(() =>
      load({ TRUSTED_CLIENT_IP_HEADER: '  X-Forwarded-For  ', EDGE_SHARED_SECRET: A_REAL_SECRET }),
    ).toThrow(EnvValidationError)
    expect(() =>
      load({ TRUSTED_CLIENT_IP_HEADER: 'CF-Connecting-IP', EDGE_SHARED_SECRET: A_REAL_SECRET }),
    ).toThrow(EnvValidationError)
  })

  it('says which variable is wrong, which name it refused, and what to set instead', () => {
    expect(() =>
      load({ TRUSTED_CLIENT_IP_HEADER: 'X-Forwarded-For', EDGE_SHARED_SECRET: A_REAL_SECRET }),
    ).toThrow(/TRUSTED_CLIENT_IP_HEADER.*x-forwarded-for.*x-sa-client-ip/s)
  })

  it('still accepts the header the Worker actually stamps', () => {
    const config = load({
      TRUSTED_CLIENT_IP_HEADER: 'x-sa-client-ip',
      EDGE_SHARED_SECRET: A_REAL_SECRET,
    })
    expect(config.trustedClientIpHeader).toBe('x-sa-client-ip')
  })

  it('does not refuse a name that merely resembles one of them', () => {
    // The check is membership in a closed set, not a substring or prefix rule — a
    // deployment that legitimately stamps e.g. x-sa-forwarded-for must still boot.
    const config = load({
      TRUSTED_CLIENT_IP_HEADER: 'x-sa-forwarded-for',
      EDGE_SHARED_SECRET: A_REAL_SECRET,
    })
    expect(config.trustedClientIpHeader).toBe('x-sa-forwarded-for')
  })
})

describe('A8 — with neither half set the service boots exactly as today (A4)', () => {
  it('boots with both variables absent, and carries neither', () => {
    const config = load({})
    expect(config.trustedClientIpHeader).toBeUndefined()
    expect(config.edgeSharedSecret).toBeUndefined()
  })

  it('boots with both variables present but blank — blank means unset, not half-configured', () => {
    const config = load({ TRUSTED_CLIENT_IP_HEADER: '', EDGE_SHARED_SECRET: '   ' })
    expect(config.trustedClientIpHeader).toBeUndefined()
    expect(config.edgeSharedSecret).toBeUndefined()
  })
})
