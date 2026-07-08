// Typed domain errors (DD §5.4). The service/provider layers throw these
// carrying a shared `ErrorCode`; a single Hono `onError` (http/error-handler.ts)
// maps them to the `{ error: { code, message } }` wire shape + HTTP status.
// Services never build HTTP responses; this is the clean seam.
import type { ErrorCode } from '@say-again/shared'

export class DomainError extends Error {
  readonly code: ErrorCode
  // The underlying cause is kept for SERVER-SIDE logging only — never serialized
  // to the client (AC7). `message` is the safe, client-showable string.
  readonly cause?: unknown
  constructor(code: ErrorCode, message: string, cause?: unknown) {
    super(message)
    this.name = 'DomainError'
    this.code = code
    this.cause = cause
  }
}

// Helper constructors for the codes this story produces
// (validation_failed / unauthenticated / not_found / translation_unavailable /
// service_unavailable / rate_limited / limit_reached).
export function validationFailed(message: string, cause?: unknown): DomainError {
  return new DomainError('validation_failed', message, cause)
}

// The free/anon card-limit backstop (Story 4.2, AC5). The `limit_reached` code +
// its 403 status already exist in shared/errors.ts + http/error-handler.ts; this
// is the factory the service layer throws so it propagates as a deliberate 403
// (never swallowed into the 503 store-error wrapper).
export function limitReached(message = 'Card limit reached.', cause?: unknown): DomainError {
  return new DomainError('limit_reached', message, cause)
}

export function unauthenticated(
  message = 'Authentication required.',
  cause?: unknown,
): DomainError {
  return new DomainError('unauthenticated', message, cause)
}

export function notFound(message = 'Resource not found.', cause?: unknown): DomainError {
  return new DomainError('not_found', message, cause)
}

export function translationUnavailable(cause?: unknown): DomainError {
  return new DomainError(
    'translation_unavailable',
    'Translation is temporarily unavailable. Please try again later.',
    cause,
  )
}

export function serviceUnavailable(
  message = 'Service is temporarily unavailable. Please try again later.',
  cause?: unknown,
): DomainError {
  return new DomainError('service_unavailable', message, cause)
}

export function rateLimited(
  message = 'Too many attempts. Please wait a bit and try again.',
  cause?: unknown,
): DomainError {
  return new DomainError('rate_limited', message, cause)
}
