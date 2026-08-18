// EXP-01 (AI shadowing): which language the recogniser listens for.
//
// WHY THE VIEWER PICKS IT and we do not detect it. The caption track's own language is
// not carried to the strip today, and threading it (sniffer → transcript source → store)
// is a change to shipped message shapes this experiment has not earned. Guessing from
// the text is worse than asking: Spanish, French, Italian, Portuguese and German share
// an alphabet, so a guesser is wrong exactly where a learner needs it right — and a
// wrong language does not fail loudly, it scores a perfect repetition at 0%.
//
// So: one control in the panel, remembered. It is stored on its own key rather than in
// the settings schema — an experiment that may be deleted next week should not leave a
// field behind in the settings the whole product validates and migrates.

import { storage } from 'wxt/storage'

// A bare string on its own key. No `version`/`migrations`, matching the other
// unversioned scalars (`local:installId`, `local:extensionEnabled`): a language tag has
// no shape that can change, and `coerceLanguage` already handles a value we stopped
// offering — which is the only way this key can go stale.
const langItem = storage.defineItem<string | null>('local:expShadowingLang', {
  fallback: null,
})

export interface ShadowingLanguage {
  /** BCP-47 tag handed to the Web Speech API. */
  readonly code: string
  /** What the viewer reads in the picker. */
  readonly label: string
}

/** Kept short on purpose: the ones a shadowing learner is most likely to be studying,
 *  plus the regional splits that genuinely change recognition (en-US/en-GB,
 *  es-ES/es-MX, pt-BR/pt-PT). A longer list is a scrolling menu in a panel that is
 *  meant to be one glance. */
export const SHADOWING_LANGUAGES: readonly ShadowingLanguage[] = [
  { code: 'en-US', label: 'English (US)' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'es-ES', label: 'Español (España)' },
  { code: 'es-MX', label: 'Español (México)' },
  { code: 'fr-FR', label: 'Français' },
  { code: 'de-DE', label: 'Deutsch' },
  { code: 'it-IT', label: 'Italiano' },
  { code: 'pt-BR', label: 'Português (Brasil)' },
  { code: 'pt-PT', label: 'Português (Portugal)' },
  { code: 'nl-NL', label: 'Nederlands' },
  { code: 'pl-PL', label: 'Polski' },
  { code: 'tr-TR', label: 'Türkçe' },
  { code: 'ru-RU', label: 'Русский' },
  { code: 'uk-UA', label: 'Українська' },
  { code: 'ja-JP', label: '日本語' },
  { code: 'ko-KR', label: '한국어' },
  { code: 'zh-CN', label: '中文 (简体)' },
]

export const DEFAULT_LANGUAGE = 'en-US'

/** A stored value only counts if it is still one of the offered codes — the list can
 *  shrink between versions, and a code we no longer offer would leave the picker
 *  showing nothing while the recogniser listened for something else. */
export function coerceLanguage(stored: unknown): string {
  return typeof stored === 'string' && SHADOWING_LANGUAGES.some((l) => l.code === stored)
    ? stored
    : DEFAULT_LANGUAGE
}

/** Read the remembered choice. Never rejects: an unreadable store means the default,
 *  not a broken panel. */
export async function loadLanguage(): Promise<string> {
  try {
    return coerceLanguage(await langItem.getValue())
  } catch {
    return DEFAULT_LANGUAGE
  }
}

/** Remember the choice. Failing to write costs the viewer one re-pick, so it is
 *  swallowed rather than surfaced. */
export async function saveLanguage(code: string): Promise<void> {
  try {
    await langItem.setValue(coerceLanguage(code))
  } catch {
    /* the picker still holds the choice for this page */
  }
}
