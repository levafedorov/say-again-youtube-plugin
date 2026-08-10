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

// DW-99 — the body must be DECLARED as JSON, not merely parse as JSON.
//
// WHY THIS IS A SECURITY GATE AND NOT TIDINESS. A cross-origin `fetch` with
// `Content-Type: text/plain` is a CORS *simple* request: the browser sends no
// preflight, asks nobody, and delivers the body straight to us. So any web page
// on the internet could post a JSON body labelled `text/plain`, we would parse
// it exactly like a real one, call Google, and be billed. The attacking page
// cannot READ the answer — but the money is already spent, and CORS was never
// going to stop that: it governs who may read a response, never who may cause
// execution. (Note `http/middleware/cors.ts` does now exist — added for Firefox
// — and it changes nothing here. It names `content-type` as an allowed *request*
// header, which is about preflighted requests; the `text/plain` route skips the
// preflight entirely and so never meets it.)
//
// Requiring `application/json` puts the request back into the preflighted class:
// the browser must ask first, and our CORS middleware answers only extension
// origins. A non-browser caller (curl, a script) still reaches us — nothing here
// pretends otherwise — but it is no longer every visitor of every website, and
// the daily character budget (DD-36) bounds what any caller can spend.
const JSON_MEDIA_TYPE = 'application/json'

/**
 * Is `Content-Type` declaring JSON?
 *
 * Only the MEDIA TYPE is compared — everything from the first `;` is a parameter
 * list (`charset=utf-8` is the one real clients send, and `fetch` appends it on
 * its own) and is deliberately ignored rather than matched. The comparison is
 * case-insensitive because RFC 9110 says type and subtype are, so `APPLICATION/JSON`
 * is the same declaration as `application/json` and refusing it would be a bug
 * rather than a defence. Surrounding whitespace is trimmed for the same reason.
 *
 * An ABSENT header is not JSON: `undefined` reaches here and fails, which is the
 * whole point — the simple-request shape includes sending no `Content-Type` at all.
 */
function declaresJson(contentType: string | undefined): boolean {
  if (contentType === undefined) return false
  const mediaType = contentType.split(';', 1)[0]!.trim().toLowerCase()
  return mediaType === JSON_MEDIA_TYPE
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
    // AFTER the rate limiter (a flood of mislabelled bodies is still a flood, and
    // should still be throttled per IP) and BEFORE the body is read at all — the
    // point is that nothing downstream, and certainly not the vendor, is reached.
    // No new error code: this is an invalid request like any other, so it uses the
    // `validation_failed` 400 the route already produces.
    if (!declaresJson(c.req.header('content-type'))) {
      throw validationFailed('Content type must be application/json.')
    }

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
