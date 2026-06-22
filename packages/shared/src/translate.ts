// The POST /translate request/response contract (DD §5.3, DD-12, A-06).
// Defined once with Zod 4 Mini so the backend validates at runtime and both
// packages derive the same static types from one schema — the contract can't
// drift between extension and backend.
import * as z from 'zod/mini'
import { SUPPORTED_LANGUAGE_CODES, type SupportedLanguageCode } from './languages.js'

// Caps per-call vendor cost (T-17) while comfortably covering a multi-line
// caption selection. Single constant — adjust here if product wants tighter.
export const MAX_TRANSLATE_TEXT_LENGTH = 1000

export const TranslateRequestSchema = z.object({
  // `\S` (partial match) rejects whitespace-only input like "   " without
  // mutating the value — minLength(1) alone would let a blank selection through
  // to a paid vendor call. Trimming is left to the caller (the contract keeps
  // the exact selected text as the cache key).
  text: z
    .string()
    .check(
      z.minLength(1),
      z.maxLength(MAX_TRANSLATE_TEXT_LENGTH),
      z.regex(/\S/, { error: 'text must contain a non-whitespace character' }),
    ),
  targetLang: z.enum(SUPPORTED_LANGUAGE_CODES),
})

export type TranslateRequest = z.infer<typeof TranslateRequestSchema>

export interface TranslateResponse {
  translation: string
}

// Re-exported for callers that want the request type's language field directly.
export type { SupportedLanguageCode }
