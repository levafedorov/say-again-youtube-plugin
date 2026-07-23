// Extension-internal message contract for the content ↔ background translate
// round-trip. NOT exported from shared/ — this is the internal runtime wire,
// not the API contract. Import API types (ErrorCode, SupportedLanguageCode,
// TranslateRequest/Response) from @say-again/shared.
import type { ErrorCode, SupportedLanguageCode } from '@say-again/shared'

export interface TranslateMessage {
  type: 'translate'
  text: string
  targetLang: SupportedLanguageCode
}

// Manual "Retry" for a card whose background translation exhausted its automatic
// retries (attempts >= MAX_ATTEMPTS) and is stuck rendering "Translating…". The worker
// resets the card's backoff entry and runs an immediate pass. Fire-and-forget from the
// content side (the visual updates reactively via the retry-state watcher).
export interface TranslateRetryMessage {
  type: 'translate/retry'
  id: string
}

export type TranslateRetryResponse = { ok: boolean }

export type TranslateMessageResponse =
  | { ok: true; translation: string }
  | { ok: false; code: ErrorCode | 'network_error' }
