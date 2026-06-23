import { SUPPORTED_LANGUAGES } from '@say-again/shared'
import type { SupportedLanguage } from '@say-again/shared'

export function filterLanguages(query: string): readonly SupportedLanguage[] {
  const q = query.trim().toLowerCase()
  if (!q) return SUPPORTED_LANGUAGES
  return SUPPORTED_LANGUAGES.filter(
    (lang) => lang.label.toLowerCase().includes(q) || lang.code.toLowerCase().includes(q),
  )
}
