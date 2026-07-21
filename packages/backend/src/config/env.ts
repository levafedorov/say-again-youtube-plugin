// Startup environment validation (AC1, AC2; DD §5.5, Epic-1 retro item 4).
// `loadEnv` is a PURE function over an injectable `source` so AC2 can be
// unit-tested without spawning a process: it THROWS a typed error naming the
// missing variable(s); `index.ts` is the only place that turns that throw into
// `process.exit(1)`.
// Story 3.1: SUPABASE_JWKS_URL added for local JWT verification (AC5). This project
// uses asymmetric signing keys (JWKS), not the legacy HS256 shared secret — see
// Dev Agent Record Task 0 finding.
// Story 4.1: STRIPE_SECRET_KEY (instantiates the SDK) + STRIPE_WEBHOOK_SECRET
// (signature verification) landed for the webhook.
// Story 4.3: STRIPE_PORTAL_RETURN_URL landed here — the public https URL Stripe
// returns the user to after they close the Customer Portal (POST /billing/portal).
// 4.1 deliberately deferred it (adding it then would have failed every deploy for
// an unused var); it is now required because the portal endpoint consumes it.
// Its VALUE is a deploy decision (a public https:// URL — Stripe rejects non-http
// and a chrome-extension:// page can't be used); the repo carries only the name.
// CI/CD plan P3: GOOGLE_APPLICATION_CREDENTIALS is deliberately NOT required (and
// not carried in the config) — no backend code reads it. The Google client resolves
// credentials itself via ADC: from that env var when set (local dev, key file) or
// from the attached service account on Cloud Run, where the var is absent.

export interface BackendConfig {
  supabaseUrl: string
  supabaseSecretKey: string
  supabaseJwksUrl: string
  gcpProjectId: string
  stripeSecretKey: string
  stripeWebhookSecret: string
  stripePortalReturnUrl: string
  port: number
}

const REQUIRED_VARS = [
  'SUPABASE_URL',
  'SUPABASE_SECRET_KEY',
  'SUPABASE_JWKS_URL',
  'GCP_PROJECT_ID',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'STRIPE_PORTAL_RETURN_URL',
] as const

const DEFAULT_PORT = 3000

// Thrown when one or more required env vars are absent/blank. Carries the list
// so callers (and tests) can assert on exactly which variables were missing.
export class EnvValidationError extends Error {
  readonly missing: readonly string[]
  constructor(missing: readonly string[]) {
    super(`Missing required environment variable(s): ${missing.join(', ')}`)
    this.name = 'EnvValidationError'
    this.missing = missing
  }
}

// STRIPE_PORTAL_RETURN_URL must be a real public https:// URL — Stripe's
// billingPortal.sessions.create rejects a non-http return_url, and a
// chrome-extension:// page can't be used. Validating only presence (blank check)
// lets a scheme-less or http:// typo boot green, then fail at the user's first
// "Manage subscription" click (surfacing as a 503). Fail fast at startup instead.
function isHttpsUrl(raw: string): boolean {
  try {
    return new URL(raw).protocol === 'https:'
  } catch {
    return false
  }
}

function resolvePort(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === '') return DEFAULT_PORT
  // Strict base-10 digits only — Number() would silently coerce hex/octal/float
  // (e.g. Number('0x1F') === 31), binding an unintended port.
  const trimmed = raw.trim()
  const port = Number(trimmed)
  if (!/^\d+$/.test(trimmed) || port <= 0 || port > 65535) {
    throw new EnvValidationError([`PORT (invalid value "${raw}")`])
  }
  return port
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): BackendConfig {
  const missing = REQUIRED_VARS.filter((key) => {
    const value = source[key]
    return value === undefined || value.trim() === ''
  })
  if (missing.length > 0) {
    throw new EnvValidationError(missing)
  }

  // Present but malformed is still a fatal misconfiguration (same fail-fast contract
  // as a missing var): a non-https STRIPE_PORTAL_RETURN_URL would only blow up later
  // at portal-session creation, per-user, as an opaque 503.
  const portalReturnUrl = source.STRIPE_PORTAL_RETURN_URL!
  if (!isHttpsUrl(portalReturnUrl)) {
    throw new EnvValidationError([
      `STRIPE_PORTAL_RETURN_URL (must be a valid https:// URL, got "${portalReturnUrl}")`,
    ])
  }

  return {
    supabaseUrl: source.SUPABASE_URL!,
    supabaseSecretKey: source.SUPABASE_SECRET_KEY!,
    supabaseJwksUrl: source.SUPABASE_JWKS_URL!,
    gcpProjectId: source.GCP_PROJECT_ID!,
    stripeSecretKey: source.STRIPE_SECRET_KEY!,
    stripeWebhookSecret: source.STRIPE_WEBHOOK_SECRET!,
    stripePortalReturnUrl: portalReturnUrl,
    port: resolvePort(source.PORT),
  }
}
