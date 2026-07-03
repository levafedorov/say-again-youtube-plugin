// POST /auth/* routes (DD §5.3, AC 1–5, 7, 9, 10).
// Public: /signup, /confirm-email, /signin, /refresh. Protected: /signout (requireAuth).
// No business logic here — parse, validate, delegate to IdentityProvider, shape response.
import { Hono } from 'hono'
import {
  SignUpRequestSchema,
  SignInRequestSchema,
  ConfirmEmailRequestSchema,
  OAuthRequestSchema,
  PasswordResetRequestSchema,
  PasswordUpdateRequestSchema,
  RefreshRequestSchema,
  type AuthSession,
} from '@say-again/shared'
import { validationFailed, unauthenticated } from '../../services/errors.js'
import type { IdentityProvider } from '../../providers/identity-provider.js'
import type { MiddlewareHandler } from 'hono'
import type { RateLimiter, RateLimitPolicy } from '../middleware/rate-limit.js'

const MIN = 60_000
const HOUR = 60 * MIN

// Per-IP rate-limit policies for the public auth routes (Epic 3 retro audit).
// Tuned to be generous for legitimate use but to blunt brute force / spam:
// the OTP routes (confirm-email, password-update) and signin are the sharpest
// targets. /refresh is generous (the worker single-flights it) and a 429 there is
// treated by the extension as a transient outage — never a sign-out (refresh-api).
export const AUTH_RATE_LIMITS: Record<string, RateLimitPolicy> = {
  signup: { limit: 5, windowMs: HOUR },
  signin: { limit: 10, windowMs: 15 * MIN },
  confirmEmail: { limit: 10, windowMs: 15 * MIN },
  refresh: { limit: 60, windowMs: 5 * MIN },
  oauthGoogle: { limit: 30, windowMs: 15 * MIN },
  passwordReset: { limit: 5, windowMs: HOUR },
  passwordUpdate: { limit: 10, windowMs: 15 * MIN },
}

interface ZodIssue {
  path: PropertyKey[]
  message: string
}

function formatIssues(issues: ZodIssue[]): string {
  return issues
    .map((issue) => {
      const field = issue.path.length > 0 ? issue.path.join('.') : 'body'
      return `${field}: ${issue.message}`
    })
    .join('; ')
}

async function parseJson(c: { req: { json(): Promise<unknown> } }): Promise<unknown> {
  try {
    return await c.req.json()
  } catch {
    throw validationFailed('Request body must be valid JSON.')
  }
}

export function createAuthRoute(
  provider: IdentityProvider,
  requireAuth: MiddlewareHandler,
  rateLimit?: RateLimiter,
): Hono {
  const route = new Hono()

  // Rate-limit middleware for a route, or a passthrough when no limiter is
  // injected (unit tests build the app without one, keeping behavior unchanged).
  // Returns a single MiddlewareHandler so Hono's fixed-arity .post overloads
  // resolve (a spread array does not).
  const passthrough: MiddlewareHandler = async (_c, next) => { await next() }
  const rl = (bucket: string, policy: RateLimitPolicy): MiddlewareHandler =>
    rateLimit ? rateLimit.middleware(bucket, policy) : passthrough

  route.post('/signup', rl('auth:signup', AUTH_RATE_LIMITS.signup), async (c) => {
    const raw = await parseJson(c)
    const parsed = SignUpRequestSchema.safeParse(raw)
    if (!parsed.success) {
      throw validationFailed(formatIssues(parsed.error.issues as ZodIssue[]))
    }
    await provider.signUp(parsed.data.email, parsed.data.password)
    return c.json({ ok: true })
  })

  route.post('/confirm-email', rl('auth:confirm-email', AUTH_RATE_LIMITS.confirmEmail), async (c) => {
    const raw = await parseJson(c)
    const parsed = ConfirmEmailRequestSchema.safeParse(raw)
    if (!parsed.success) {
      throw validationFailed(formatIssues(parsed.error.issues as ZodIssue[]))
    }
    const session: AuthSession = await provider.confirmEmail(
      parsed.data.email,
      parsed.data.code,
    )
    return c.json(session)
  })

  route.post('/signin', rl('auth:signin', AUTH_RATE_LIMITS.signin), async (c) => {
    const raw = await parseJson(c)
    const parsed = SignInRequestSchema.safeParse(raw)
    if (!parsed.success) {
      throw validationFailed(formatIssues(parsed.error.issues as ZodIssue[]))
    }
    const session: AuthSession = await provider.signIn(
      parsed.data.email,
      parsed.data.password,
    )
    return c.json(session)
  })

  // PUBLIC (NOT requireAuth-gated): the access token is expired at refresh time,
  // so the access-token JWT check must not gate this route (AC11). The worker
  // sends the stored refresh token; we exchange it for a fresh AuthSession and
  // return the same shape as /signin. A rejected refresh token surfaces as 401
  // (worker signs out, AC9); an Auth outage as 503 (worker keeps running, AC8) —
  // that mapping lives in IdentityProvider.refreshSession.
  route.post('/refresh', rl('auth:refresh', AUTH_RATE_LIMITS.refresh), async (c) => {
    const raw = await parseJson(c)
    const parsed = RefreshRequestSchema.safeParse(raw)
    if (!parsed.success) {
      throw validationFailed(formatIssues(parsed.error.issues as ZodIssue[]))
    }
    const session: AuthSession = await provider.refreshSession(parsed.data.refreshToken)
    return c.json(session)
  })

  route.post('/oauth/google', rl('auth:oauth-google', AUTH_RATE_LIMITS.oauthGoogle), async (c) => {
    const raw = await parseJson(c)
    const parsed = OAuthRequestSchema.safeParse(raw)
    if (!parsed.success) {
      throw validationFailed(formatIssues(parsed.error.issues as ZodIssue[]))
    }
    const url = await provider.getGoogleAuthorizeUrl(parsed.data.redirectTo)
    return c.json({ url })
  })

  route.post('/password-reset', rl('auth:password-reset', AUTH_RATE_LIMITS.passwordReset), async (c) => {
    const raw = await parseJson(c)
    const parsed = PasswordResetRequestSchema.safeParse(raw)
    if (!parsed.success) {
      throw validationFailed(formatIssues(parsed.error.issues as ZodIssue[]))
    }
    await provider.requestPasswordReset(parsed.data.email)
    return c.json({ ok: true })
  })

  route.post('/password-update', rl('auth:password-update', AUTH_RATE_LIMITS.passwordUpdate), async (c) => {
    const raw = await parseJson(c)
    const parsed = PasswordUpdateRequestSchema.safeParse(raw)
    if (!parsed.success) {
      throw validationFailed(formatIssues(parsed.error.issues as ZodIssue[]))
    }
    await provider.updatePassword(parsed.data.email, parsed.data.code, parsed.data.newPassword)
    return c.json({ ok: true })
  })

  route.post('/signout', requireAuth, async (c) => {
    const authHeader = c.req.header('Authorization')
    if (!authHeader?.startsWith('Bearer ')) throw unauthenticated()
    const accessToken = authHeader.slice(7)
    await provider.signOut(accessToken)
    return c.json({ ok: true })
  })

  return route
}
