// Startup environment validation (AC1, AC2; DD §5.5, Epic-1 retro item 4).
// `loadEnv` is a PURE function over an injectable `source` so AC2 can be
// unit-tested without spawning a process: it THROWS a typed error naming the
// missing variable(s); `index.ts` is the only place that turns that throw into
// `process.exit(1)`. Only the four vars this story actually needs are required
// — auth/Stripe/JWT vars (DD §5.5) arrive with Epics 3–4, not here (scope).

export interface BackendConfig {
  supabaseUrl: string
  supabaseSecretKey: string
  googleApplicationCredentials: string
  gcpProjectId: string
  port: number
}

const REQUIRED_VARS = [
  'SUPABASE_URL',
  'SUPABASE_SECRET_KEY',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'GCP_PROJECT_ID',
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

  return {
    supabaseUrl: source.SUPABASE_URL!,
    supabaseSecretKey: source.SUPABASE_SECRET_KEY!,
    googleApplicationCredentials: source.GOOGLE_APPLICATION_CREDENTIALS!,
    gcpProjectId: source.GCP_PROJECT_ID!,
    port: resolvePort(source.PORT),
  }
}
