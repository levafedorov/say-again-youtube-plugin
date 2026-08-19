// EXP-01 (AI shadowing): which language the recogniser listens for.
//
// It is the language of the subtitle track on screen — the viewer is repeating THAT
// text, so there is nothing to ask them about. It arrives with the transcript itself:
// the timedtext request names it (`tlang` when the track is translated, otherwise
// `lang`), the sniffer carries it on the `timedtext-body` message, and the store holds
// it beside the cues.
//
// This module is the one translation step in between: YouTube's code is a bare language
// ('en', 'es', 'pt-BR'), while the Web Speech API wants a BCP-47 language-REGION tag and
// behaves badly without one.

/** Used when the track did not name a language at all, or named one we have no region
 *  for. English is the honest default for a YouTube-wide audience — and a wrong guess
 *  here is visible immediately (a perfect repetition scoring near zero), not silent. */
export const DEFAULT_LANGUAGE = 'en-US'

/**
 * A region for each bare language code we are likely to meet. The choice inside a
 * language matters less than having one: `es` alone makes Chrome fall back to its own
 * locale, which is how a Spanish learner ends up being scored against English.
 */
const REGION_OF: Readonly<Record<string, string>> = {
  en: 'en-US',
  es: 'es-ES',
  fr: 'fr-FR',
  de: 'de-DE',
  it: 'it-IT',
  pt: 'pt-BR',
  nl: 'nl-NL',
  pl: 'pl-PL',
  tr: 'tr-TR',
  ru: 'ru-RU',
  uk: 'uk-UA',
  cs: 'cs-CZ',
  sv: 'sv-SE',
  da: 'da-DK',
  nb: 'nb-NO',
  no: 'nb-NO',
  fi: 'fi-FI',
  el: 'el-GR',
  ro: 'ro-RO',
  hu: 'hu-HU',
  bg: 'bg-BG',
  he: 'he-IL',
  ar: 'ar-SA',
  fa: 'fa-IR',
  hi: 'hi-IN',
  id: 'id-ID',
  ms: 'ms-MY',
  th: 'th-TH',
  vi: 'vi-VN',
  ja: 'ja-JP',
  ko: 'ko-KR',
  zh: 'zh-CN',
}

/**
 * Turn whatever the caption track called itself into a tag the speech API accepts.
 *
 *   'es'        → 'es-ES'
 *   'pt-BR'     → 'pt-BR'     (already regioned — kept as is)
 *   'zh-Hans'   → 'zh-CN'     (a script subtag is not a region; fall back to the base)
 *   'a.en'      → 'en-US'     (YouTube's auto-generated track prefix)
 *   '' / junk   → 'en-US'
 */
export function toRecognitionLang(trackLang: string | null | undefined): string {
  if (typeof trackLang !== 'string' || trackLang.trim() === '') return DEFAULT_LANGUAGE

  // YouTube marks auto-generated tracks 'a.en' / 'asr.en' and translated ones plainly.
  const cleaned = trackLang.trim().replace(/^(a|asr)\./i, '')
  const [base, second] = cleaned.split(/[-_]/)
  const lower = (base ?? '').toLowerCase()
  if (!lower) return DEFAULT_LANGUAGE

  // A real region subtag is two letters (or three digits, e.g. es-419). A script subtag
  // ('Hans', 'Latn') is four letters and is NOT a region — the API rejects the pair, so
  // those fall through to the base language's default region.
  if (second && /^([A-Za-z]{2}|\d{3})$/.test(second)) return `${lower}-${second.toUpperCase()}`

  return REGION_OF[lower] ?? DEFAULT_LANGUAGE
}
