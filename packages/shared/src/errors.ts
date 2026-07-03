// The single source of truth for the API error contract (DD §5.4 / epics A-16).
// Both the backend (which throws domain errors mapped to this shape) and the
// extension client (which branches on `code`, never on `message`) import these.
// Replaces the Story-1.1 placeholder set; do not re-add the old UPPER_CASE codes.

export type ErrorCode =
  | 'unauthenticated'
  | 'validation_failed'
  | 'limit_reached'
  | 'not_found'
  | 'rate_limited'
  | 'translation_unavailable'
  | 'service_unavailable'
  | 'internal'

// Every backend failure serializes to this exact shape — no internal details leak.
export interface ApiError {
  error: {
    code: ErrorCode
    message: string
  }
}
