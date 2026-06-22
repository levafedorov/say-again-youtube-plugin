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

export type TranslateMessageResponse =
  | { ok: true; translation: string }
  | { ok: false; code: ErrorCode | 'network_error' }
