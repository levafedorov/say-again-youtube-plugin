// The supported translation target-language list — defined ONCE here (DD §4.4,
// considerations T-16) and consumed by both sides: the backend validates
// `targetLang` against it (Story 2.1), and the extension's native-language
// picker renders it (Story 2.4). Codes are Google Cloud Translation v2 target
// codes (ISO-639-1). Adding/removing a language needs an extension release —
// that is the accepted T-16 trade-off. The starter set below is a reasonable
// common subset and is intentionally extensible.

export interface SupportedLanguage {
  /** Google Cloud Translation v2 target-language code (ISO-639-1). */
  code: string
  /** Human-readable label for the Story 2.4 picker. */
  label: string
}

export const SUPPORTED_LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'ru', label: 'Russian' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'it', label: 'Italian' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'pl', label: 'Polish' },
  { code: 'uk', label: 'Ukrainian' },
  { code: 'tr', label: 'Turkish' },
  { code: 'ar', label: 'Arabic' },
  { code: 'hi', label: 'Hindi' },
  { code: 'zh', label: 'Chinese' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'nl', label: 'Dutch' },
  { code: 'sv', label: 'Swedish' },
  { code: 'cs', label: 'Czech' },
] as const satisfies readonly SupportedLanguage[]

// Derived literal union of the codes above — the type the backend and picker use.
export type SupportedLanguageCode = (typeof SUPPORTED_LANGUAGES)[number]['code']

// Non-empty readonly tuple of codes, for `z.enum(...)` (translate.ts) and any
// membership check. Kept in lock-step with SUPPORTED_LANGUAGES (single source).
export const SUPPORTED_LANGUAGE_CODES = SUPPORTED_LANGUAGES.map(
  (lang) => lang.code,
) as SupportedLanguageCode[] as [SupportedLanguageCode, ...SupportedLanguageCode[]]
