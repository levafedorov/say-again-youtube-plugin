// POST /translate route (DD §5.3). HTTP layer only: parse + validate with the
// shared Zod schema, delegate to the service, shape the response. No business
// logic, no vendor knowledge. Validation/vendor failures are thrown as domain
// errors and mapped centrally by error-handler.ts (AC5, AC6, AC7).
import { Hono } from 'hono'
import { TranslateRequestSchema, type TranslateResponse } from '@say-again/shared'
import { validationFailed } from '../../services/errors.js'
import type { TranslationService } from '../../services/translation-service.js'
import type { RateLimiter, RateLimitPolicy } from '../middleware/rate-limit.js'
import type { MiddlewareHandler } from 'hono'

// /translate is public and triggers a PAID vendor call — throttle per IP to blunt
// cost-amplification abuse (Epic 3 retro audit). Generous for real subtitle use.
export const TRANSLATE_RATE_LIMIT: RateLimitPolicy = { limit: 30, windowMs: 60_000 }

interface ZodIssue {
  path: PropertyKey[]
  message: string
}

// Build a safe, field-level message from Zod issues — never a stack/SDK error.
function formatIssues(issues: ZodIssue[]): string {
  return issues
    .map((issue) => {
      const field = issue.path.length > 0 ? issue.path.join('.') : 'body'
      return `${field}: ${issue.message}`
    })
    .join('; ')
}

export function createTranslateRoute(
  service: TranslationService,
  rateLimit?: RateLimiter,
): Hono {
  const route = new Hono()

  const passthrough: MiddlewareHandler = async (_c, next) => { await next() }
  const rl: MiddlewareHandler = rateLimit
    ? rateLimit.middleware('translate', TRANSLATE_RATE_LIMIT)
    : passthrough

  route.post('/', rl, async (c) => {
    let raw: unknown
    try {
      raw = await c.req.json()
    } catch {
      throw validationFailed('Request body must be valid JSON.')
    }

    const parsed = TranslateRequestSchema.safeParse(raw)
    if (!parsed.success) {
      throw validationFailed(formatIssues(parsed.error.issues as ZodIssue[]))
    }

    const translation = await service.translate(
      parsed.data.text,
      parsed.data.targetLang,
    )
    const body: TranslateResponse = { translation }
    return c.json(body)
  })

  return route
}
