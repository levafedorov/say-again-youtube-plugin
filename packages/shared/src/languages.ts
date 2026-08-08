// The supported translation target-language list — defined ONCE here (DD §4.4,
// considerations T-16) and consumed by both sides: the backend validates
// `targetLang` against it (Story 2.1), and the extension's native-language
// picker renders it (Story 2.4). Codes are Google Cloud Translation v2 target
// codes (ISO-639-1). Adding/removing a language needs an extension release —
// that is the accepted T-16 trade-off. The starter set below is a reasonable
// common subset and is intentionally extensible.
//
// THIS LIST IS ALSO PRINTED IN THE STORE LISTING. `docs/store/listing.md` §3
// names every one of them in its "YOUR LANGUAGES" block, and that copy lives in
// a Chrome Web Store dashboard field, so nothing automated can hold the two
// together — the storefront and the bundled icon drifted apart for months in
// exactly this shape. Changing this list therefore costs three steps, not one:
// the extension release, the edit to listing.md §3, and a paste into the
// dashboard (which needs no release of its own). Note that the listing
// deliberately promises the language you WATCH in is unrestricted — the backend
// sends no source language to Google — so only the target list below is a
// promise this file has to keep.

export interface SupportedLanguage {
  /** Google Cloud Translation v2 target-language code (ISO-639-1). */
  code: string
  /** English name — the Story 2.4 picker label + the redesign "English name". */
  label: string
  /** The language's name in its own script (e.g. "Español"), for the redesign
      language pickers (Story 6.3 first-run window / 6.4 settings), AC-48. */
  native: string
}

export const SUPPORTED_LANGUAGES = [
  { code: 'en', label: 'English', native: 'English' },
  { code: 'ru', label: 'Russian', native: 'Русский' },
  { code: 'es', label: 'Spanish', native: 'Español' },
  { code: 'fr', label: 'French', native: 'Français' },
  { code: 'de', label: 'German', native: 'Deutsch' },
  { code: 'it', label: 'Italian', native: 'Italiano' },
  { code: 'pt', label: 'Portuguese', native: 'Português' },
  { code: 'pl', label: 'Polish', native: 'Polski' },
  { code: 'uk', label: 'Ukrainian', native: 'Українська' },
  { code: 'tr', label: 'Turkish', native: 'Türkçe' },
  { code: 'ar', label: 'Arabic', native: 'العربية' },
  { code: 'hi', label: 'Hindi', native: 'हिन्दी' },
  { code: 'zh', label: 'Chinese', native: '中文' },
  { code: 'ja', label: 'Japanese', native: '日本語' },
  { code: 'ko', label: 'Korean', native: '한국어' },
  { code: 'nl', label: 'Dutch', native: 'Nederlands' },
  { code: 'sv', label: 'Swedish', native: 'Svenska' },
  { code: 'cs', label: 'Czech', native: 'Čeština' },
] as const satisfies readonly SupportedLanguage[]

// Derived literal union of the codes above — the type the backend and picker use.
export type SupportedLanguageCode = (typeof SUPPORTED_LANGUAGES)[number]['code']

// Non-empty readonly tuple of codes, for `z.enum(...)` (translate.ts) and any
// membership check. Kept in lock-step with SUPPORTED_LANGUAGES (single source).
export const SUPPORTED_LANGUAGE_CODES = SUPPORTED_LANGUAGES.map(
  (lang) => lang.code,
) as SupportedLanguageCode[] as [SupportedLanguageCode, ...SupportedLanguageCode[]]
