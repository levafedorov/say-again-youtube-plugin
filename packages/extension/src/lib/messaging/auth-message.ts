// Extension-internal auth message contract (NOT in shared/).
// Background worker is the sole owner of session tokens (NFR13, DD §4.1, §8).
import type { AuthSession } from '@say-again/shared'

export type AuthMessage =
  | { type: 'auth/session-established'; session: AuthSession }
  | { type: 'auth/signout' }

export type AuthMessageResponse = { ok: true } | { ok: false; error: string }
