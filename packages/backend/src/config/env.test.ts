import { describe, it, expect } from 'vitest'
import { loadEnv, EnvValidationError } from './env.js'

const FULL_ENV = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SECRET_KEY: 'secret-key',
  SUPABASE_JWKS_URL: 'https://example.supabase.co/auth/v1/.well-known/jwks.json',
  GCP_PROJECT_ID: 'my-gcp-project',
  STRIPE_SECRET_KEY: 'sk_test_123',
  STRIPE_WEBHOOK_SECRET: 'whsec_test_123',
  STRIPE_PORTAL_RETURN_URL: 'https://www.youtube.com',
} satisfies NodeJS.ProcessEnv

describe('loadEnv', () => {
  it('AC1: returns a typed config when all required vars are present', () => {
    const config = loadEnv({ ...FULL_ENV })
    expect(config).toEqual({
      supabaseUrl: 'https://example.supabase.co',
      supabaseSecretKey: 'secret-key',
      supabaseJwksUrl: 'https://example.supabase.co/auth/v1/.well-known/jwks.json',
      gcpProjectId: 'my-gcp-project',
      stripeSecretKey: 'sk_test_123',
      stripeWebhookSecret: 'whsec_test_123',
      stripePortalReturnUrl: 'https://www.youtube.com',
      port: 3000,
      // DD-32: both analytics vars are optional, so a config with none of them present
      // is a perfectly valid one — the routes exist and discard.
      posthogApiKey: undefined,
      posthogHost: undefined,
      analyticsEnvironment: 'dev',
      // DD-36: optional too, with a default in code — a deploy that has never heard
      // of this variable still boots, and still has a spending cap.
      translateDailyCharBudget: 20000,
    })
  })

  describe('analytics configuration (DD-32)', () => {
    it('boots green with NO PostHog variables — an unconfigured deploy must start', () => {
      const config = loadEnv({ ...FULL_ENV })
      expect(config.posthogApiKey).toBeUndefined()
      expect(config.posthogHost).toBeUndefined()
    })

    it('reads both variables when they are set', () => {
      const config = loadEnv({
        ...FULL_ENV,
        POSTHOG_API_KEY: 'phc_abc',
        POSTHOG_HOST: 'https://eu.i.posthog.com',
      })
      expect(config.posthogApiKey).toBe('phc_abc')
      expect(config.posthogHost).toBe('https://eu.i.posthog.com')
    })

    it('treats a present-but-blank variable as absent, not as a key', () => {
      const config = loadEnv({ ...FULL_ENV, POSTHOG_API_KEY: '   ', POSTHOG_HOST: '' })
      expect(config.posthogApiKey).toBeUndefined()
      expect(config.posthogHost).toBeUndefined()
    })

    it('AC-109: POSTHOG_ENVIRONMENT=prod is the ONLY way to get the prod stamp', () => {
      expect(loadEnv({ ...FULL_ENV, POSTHOG_ENVIRONMENT: 'prod' }).analyticsEnvironment).toBe('prod')
      expect(loadEnv({ ...FULL_ENV, POSTHOG_ENVIRONMENT: ' prod ' }).analyticsEnvironment).toBe('prod')
    })

    it('AC-109: absent, blank or misspelt means `dev` — the failure that announces itself', () => {
      // Production mislabelled as dev reads zero on a dashboard and somebody notices;
      // development mislabelled as prod is indistinguishable from real usage forever.
      expect(loadEnv({ ...FULL_ENV }).analyticsEnvironment).toBe('dev')
      expect(loadEnv({ ...FULL_ENV, POSTHOG_ENVIRONMENT: '' }).analyticsEnvironment).toBe('dev')
      expect(loadEnv({ ...FULL_ENV, POSTHOG_ENVIRONMENT: 'production' }).analyticsEnvironment).toBe('dev')
      expect(loadEnv({ ...FULL_ENV, POSTHOG_ENVIRONMENT: 'PROD' }).analyticsEnvironment).toBe('dev')
      expect(loadEnv({ ...FULL_ENV, POSTHOG_ENVIRONMENT: 'true' }).analyticsEnvironment).toBe('dev')
    })

    it('a misspelt POSTHOG_ENVIRONMENT does not stop the service booting', () => {
      expect(() => loadEnv({ ...FULL_ENV, POSTHOG_ENVIRONMENT: 'staging' })).not.toThrow()
    })
  })

  it('defaults PORT to 3000 and honours a valid PORT', () => {
    expect(loadEnv({ ...FULL_ENV }).port).toBe(3000)
    expect(loadEnv({ ...FULL_ENV, PORT: '8080' }).port).toBe(8080)
  })

  it('AC2: throws naming the missing variable', () => {
    const { SUPABASE_SECRET_KEY, ...partial } = FULL_ENV
    expect(() => loadEnv(partial)).toThrow(EnvValidationError)
    try {
      loadEnv(partial)
      expect.unreachable('loadEnv should have thrown')
    } catch (err) {
      expect(err).toBeInstanceOf(EnvValidationError)
      expect((err as EnvValidationError).missing).toEqual(['SUPABASE_SECRET_KEY'])
      expect((err as Error).message).toContain('SUPABASE_SECRET_KEY')
    }
  })

  it('throws when SUPABASE_JWKS_URL is missing', () => {
    const { SUPABASE_JWKS_URL, ...partial } = FULL_ENV
    try {
      loadEnv(partial)
      expect.unreachable('loadEnv should have thrown')
    } catch (err) {
      expect(err).toBeInstanceOf(EnvValidationError)
      expect((err as EnvValidationError).missing).toContain('SUPABASE_JWKS_URL')
    }
  })

  it('AC11: throws when STRIPE_SECRET_KEY is missing', () => {
    const { STRIPE_SECRET_KEY, ...partial } = FULL_ENV
    try {
      loadEnv(partial)
      expect.unreachable('loadEnv should have thrown')
    } catch (err) {
      expect(err).toBeInstanceOf(EnvValidationError)
      expect((err as EnvValidationError).missing).toContain('STRIPE_SECRET_KEY')
    }
  })

  it('AC11: throws when STRIPE_WEBHOOK_SECRET is missing', () => {
    const { STRIPE_WEBHOOK_SECRET, ...partial } = FULL_ENV
    try {
      loadEnv(partial)
      expect.unreachable('loadEnv should have thrown')
    } catch (err) {
      expect(err).toBeInstanceOf(EnvValidationError)
      expect((err as EnvValidationError).missing).toContain('STRIPE_WEBHOOK_SECRET')
    }
  })

  it('AC12: throws when STRIPE_PORTAL_RETURN_URL is missing', () => {
    const { STRIPE_PORTAL_RETURN_URL, ...partial } = FULL_ENV
    try {
      loadEnv(partial)
      expect.unreachable('loadEnv should have thrown')
    } catch (err) {
      expect(err).toBeInstanceOf(EnvValidationError)
      expect((err as EnvValidationError).missing).toContain('STRIPE_PORTAL_RETURN_URL')
    }
  })

  it('AC12: throws when STRIPE_PORTAL_RETURN_URL is present but not an https URL', () => {
    // Present-but-malformed is as fatal as missing — otherwise it boots green and
    // fails per-user at the first "Manage subscription" click (surfaces as a 503).
    for (const bad of ['www.youtube.com', 'http://www.youtube.com', 'not a url', 'ftp://x.io']) {
      try {
        loadEnv({ ...FULL_ENV, STRIPE_PORTAL_RETURN_URL: bad })
        expect.unreachable(`loadEnv should have thrown for "${bad}"`)
      } catch (err) {
        expect(err).toBeInstanceOf(EnvValidationError)
        expect((err as EnvValidationError).missing.join(' ')).toContain('STRIPE_PORTAL_RETURN_URL')
      }
    }
  })

  it('AC12: accepts a valid https STRIPE_PORTAL_RETURN_URL', () => {
    expect(loadEnv({ ...FULL_ENV, STRIPE_PORTAL_RETURN_URL: 'https://example.com/done' }).stripePortalReturnUrl).toBe(
      'https://example.com/done',
    )
  })

  it('treats blank/whitespace values as missing and lists every missing var', () => {
    try {
      loadEnv({ SUPABASE_URL: '', SUPABASE_SECRET_KEY: '   ' })
      expect.unreachable('loadEnv should have thrown')
    } catch (err) {
      const missing = (err as EnvValidationError).missing
      expect(missing).toContain('SUPABASE_URL')
      expect(missing).toContain('SUPABASE_SECRET_KEY')
      expect(missing).toContain('GCP_PROJECT_ID')
    }
  })

  it('rejects an invalid PORT value', () => {
    expect(() => loadEnv({ ...FULL_ENV, PORT: 'not-a-port' })).toThrow(EnvValidationError)
    expect(() => loadEnv({ ...FULL_ENV, PORT: '0' })).toThrow(EnvValidationError)
  })

  // AC-A2.7 / DD-36. The daily character budget for POST /translate. It is optional
  // (an existing deploy that has never set it must keep booting) but a value that is
  // present and unparseable is fatal, exactly like PORT: a spending guard configured
  // by a number nobody can read must not boot quietly.
  describe('TRANSLATE_DAILY_CHAR_BUDGET (DD-36)', () => {
    it('defaults to 20000 when the variable is absent — it is NOT a required var', () => {
      expect(() => loadEnv({ ...FULL_ENV })).not.toThrow()
      expect(loadEnv({ ...FULL_ENV }).translateDailyCharBudget).toBe(20000)
    })

    it('defaults to 20000 when the variable is present but blank', () => {
      // Cloud Run and .env files both make it easy to leave a key present and empty.
      expect(loadEnv({ ...FULL_ENV, TRANSLATE_DAILY_CHAR_BUDGET: '' }).translateDailyCharBudget).toBe(20000)
      expect(loadEnv({ ...FULL_ENV, TRANSLATE_DAILY_CHAR_BUDGET: '   ' }).translateDailyCharBudget).toBe(20000)
    })

    it('honours a valid value, surrounding whitespace and all', () => {
      expect(loadEnv({ ...FULL_ENV, TRANSLATE_DAILY_CHAR_BUDGET: '5000' }).translateDailyCharBudget).toBe(5000)
      expect(loadEnv({ ...FULL_ENV, TRANSLATE_DAILY_CHAR_BUDGET: ' 5000 ' }).translateDailyCharBudget).toBe(5000)
      expect(loadEnv({ ...FULL_ENV, TRANSLATE_DAILY_CHAR_BUDGET: '1000000000' }).translateDailyCharBudget).toBe(
        1_000_000_000,
      )
    })

    it('accepts 0 — the kill switch: the vendor is never called, and it ships as configuration', () => {
      // The lever to pull the day the endpoint is actually abused, with no code deploy.
      expect(() => loadEnv({ ...FULL_ENV, TRANSLATE_DAILY_CHAR_BUDGET: '0' })).not.toThrow()
      expect(loadEnv({ ...FULL_ENV, TRANSLATE_DAILY_CHAR_BUDGET: '0' }).translateDailyCharBudget).toBe(0)
    })

    it('refuses to boot on a value that is not a plain non-negative integer', () => {
      // Number() would silently coerce hex/float/exponent, binding a budget nobody
      // intended — the same trap resolvePort avoids.
      for (const bad of ['abc', '-1', '12.5', '1e3', '0x20', '1_000', '20 000', '20,000', 'Infinity']) {
        expect(() => loadEnv({ ...FULL_ENV, TRANSLATE_DAILY_CHAR_BUDGET: bad })).toThrow(EnvValidationError)
      }
    })

    it('refuses to boot on a value beyond the sane ceiling', () => {
      expect(() => loadEnv({ ...FULL_ENV, TRANSLATE_DAILY_CHAR_BUDGET: '1000000001' })).toThrow(EnvValidationError)
    })

    it('names the variable and the offending value, in the PORT style', () => {
      try {
        loadEnv({ ...FULL_ENV, TRANSLATE_DAILY_CHAR_BUDGET: 'abc' })
        expect.unreachable('loadEnv should have thrown')
      } catch (err) {
        expect(err).toBeInstanceOf(EnvValidationError)
        expect((err as EnvValidationError).missing).toEqual([
          'TRANSLATE_DAILY_CHAR_BUDGET (invalid value "abc")',
        ])
      }
    })
  })
})
