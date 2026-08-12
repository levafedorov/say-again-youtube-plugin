// The single Hono `onError` (DD §5.4). Maps a typed DomainError → the shared
// `{ error: { code, message } }` wire shape + the right HTTP status. ANY
// unknown/uncaught error becomes `internal` (500) with a generic message and
// the real cause logged server-side only — no internals ever leak (AC7).
import type { Context } from 'hono'
import { HTTPException } from 'hono/http-exception'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { ApiError, ErrorCode } from '@say-again/shared'
import { DomainError } from '../services/errors.js'

const STATUS_BY_CODE: Record<ErrorCode, ContentfulStatusCode> = {
  unauthenticated: 401,
  validation_failed: 400,
  limit_reached: 403,
  not_found: 404,
  rate_limited: 429,
  translation_unavailable: 503,
  service_unavailable: 503,
  internal: 500,
}

export function errorHandler(err: Error, c: Context): Response {
  if (err instanceof DomainError) {
    // Log the underlying cause (if any) server-side; it is never serialized.
    if (err.cause !== undefined) {
      console.error(`[${err.code}] ${err.message}`, err.cause)
    }
    const body: ApiError = { error: { code: err.code, message: err.message } }
    return c.json(body, STATUS_BY_CODE[err.code])
  }

  // Hono's own error type, honoured per the canonical handler in its API → Exception
  // docs (`if (err instanceof HTTPException) return err.getResponse()`). Nothing in
  // `src/` throws one TODAY — both `bodyLimit` call sites deliberately override
  // `onError` and throw our `validationFailed` instead, which is the right thing and
  // stays. This branch is the FLOOR under that: a middleware added later (Hono's own
  // middlewares raise HTTPException, and `basicAuth`/`jwt`/`bearerAuth` all do) would
  // otherwise fall through to the clause below and be flattened into an opaque 500
  // carrying "An unexpected error occurred." — losing the status and the reason the
  // middleware went to the trouble of choosing. `getResponse()` returns the response
  // the thrower built, so the middleware's own contract survives intact.
  //
  // It sits BELOW the DomainError branch on purpose: DomainError is our wire contract
  // (AC7) and must keep winning. It cannot in fact conflict — the two classes are
  // unrelated — but the order states which one is the house style.
  if (err instanceof HTTPException) {
    return err.getResponse()
  }

  // Unknown/uncaught → generic 500; real cause logged only (AC7).
  console.error('[internal] uncaught error', err)
  const body: ApiError = {
    error: { code: 'internal', message: 'An unexpected error occurred.' },
  }
  return c.json(body, 500)
}
