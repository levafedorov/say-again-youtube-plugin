// Translation orchestration (DD §5.1 service layer). Vendor-agnostic: depends
// ONLY on the TranslationProvider + TranslationsCache interfaces, so it is
// unit-tested with mocks and never imports a vendor SDK (DD-11).
//
// Flow: hash text → cache get (hit returns immediately, no vendor call — AC4)
//   → miss → provider.translate → cache put on success → return (AC3).
// On provider failure the provider throws `translation_unavailable`; we do NOT
// cache and do NOT retry the vendor (AC6) — the throw propagates to the route.
import { createHash } from 'node:crypto'
import type { SupportedLanguageCode } from '@say-again/shared'
import type { TranslationProvider } from '../providers/translation-provider.js'
import type { TranslationsCache } from '../providers/translations-cache.js'

export interface TranslationService {
  translate(text: string, targetLang: SupportedLanguageCode): Promise<string>
}

export interface TranslationServiceDeps {
  provider: TranslationProvider
  cache: TranslationsCache
  // Injectable so tests can assert best-effort cache-failure logging without
  // console noise; defaults to the real console.
  logger?: Pick<Console, 'error'>
}

function hashText(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

export function createTranslationService(
  deps: TranslationServiceDeps,
): TranslationService {
  const logger = deps.logger ?? console

  return {
    async translate(text, targetLang) {
      const textHash = hashText(text)

      // Cache READ is best-effort (considerations T-30): a backing-store hiccup
      // falls through to the vendor rather than failing a paid, public endpoint.
      try {
        const cached = await deps.cache.get(targetLang, textHash)
        // A non-empty cached value is a hit (AC4: vendor never called). An empty
        // string is treated as a miss so a legacy/poisoned row self-heals on the
        // next call (the provider no longer writes empty results).
        if (cached !== null && cached.length > 0) return cached
      } catch (err) {
        logger.error(
          '[translate] cache read failed; falling through to vendor',
          err,
        )
      }

      // AC3 / AC6: provider throws translation_unavailable on any vendor failure
      // — the throw propagates and the lines below never run (no cache write).
      const translation = await deps.provider.translate(text, targetLang)

      // Cache WRITE is best-effort (T-30): the translation is already computed
      // and will be returned even if persisting it fails.
      try {
        await deps.cache.put(targetLang, textHash, text, translation)
      } catch (err) {
        logger.error(
          '[translate] cache write failed; returning fresh translation',
          err,
        )
      }

      return translation
    },
  }
}
