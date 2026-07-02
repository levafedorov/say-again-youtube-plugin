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
): Hono {
  const route = new Hono()

  route.post('/signup', async (c) => {
    const raw = await parseJson(c)
    const parsed = SignUpRequestSchema.safeParse(raw)
    if (!parsed.success) {
      throw validationFailed(formatIssues(parsed.error.issues as ZodIssue[]))
    }
    await provider.signUp(parsed.data.email, parsed.data.password)
    return c.json({ ok: true })
  })

  route.post('/confirm-email', async (c) => {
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

  route.post('/signin', async (c) => {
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
  route.post('/refresh', async (c) => {
    const raw = await parseJson(c)
    const parsed = RefreshRequestSchema.safeParse(raw)
    if (!parsed.success) {
      throw validationFailed(formatIssues(parsed.error.issues as ZodIssue[]))
    }
    const session: AuthSession = await provider.refreshSession(parsed.data.refreshToken)
    return c.json(session)
  })

  route.post('/oauth/google', async (c) => {
    const raw = await parseJson(c)
    const parsed = OAuthRequestSchema.safeParse(raw)
    if (!parsed.success) {
      throw validationFailed(formatIssues(parsed.error.issues as ZodIssue[]))
    }
    const url = await provider.getGoogleAuthorizeUrl(parsed.data.redirectTo)
    return c.json({ url })
  })

  route.post('/password-reset', async (c) => {
    const raw = await parseJson(c)
    const parsed = PasswordResetRequestSchema.safeParse(raw)
    if (!parsed.success) {
      throw validationFailed(formatIssues(parsed.error.issues as ZodIssue[]))
    }
    await provider.requestPasswordReset(parsed.data.email)
    return c.json({ ok: true })
  })

  route.post('/password-update', async (c) => {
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
