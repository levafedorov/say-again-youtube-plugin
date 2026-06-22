// TranslationProvider boundary (DD §5.2, DD-13) — the ONLY code that imports the
// Google translation SDK. The service layer depends on this interface, so the
// vendor is swappable by writing a new implementation here and nothing else.
import { v2 } from '@google-cloud/translate'
import type { SupportedLanguageCode } from '@say-again/shared'
import { translationUnavailable } from '../services/errors.js'

export interface TranslationProvider {
  translate(text: string, targetLang: SupportedLanguageCode): Promise<string>
}

// Time-bound the vendor call so a slow/hung API still honours the ≤2 s NFR (AC3).
const DEFAULT_TIMEOUT_MS = 2000

export interface GoogleTranslationProviderOptions {
  projectId: string
  timeoutMs?: number
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`translation timed out after ${ms}ms`)),
      ms,
    )
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      },
    )
  })
}

export function createGoogleTranslationProvider(
  opts: GoogleTranslationProviderOptions,
): TranslationProvider {
  // Credentials resolve from GOOGLE_APPLICATION_CREDENTIALS (ADC) — DD-13 says
  // keys never live in code, so we pass only the project id.
  const client = new v2.Translate({ projectId: opts.projectId })
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS

  return {
    async translate(text, targetLang) {
      try {
        const [translation] = await withTimeout(
          client.translate(text, targetLang),
          timeoutMs,
        )
        // Never let an empty/non-string vendor result through: it would be
        // written to the immutable (target_lang, text_hash) cache row and served
        // forever. Treat it as a vendor failure (AC6) instead of caching garbage.
        if (typeof translation !== 'string' || translation.length === 0) {
          throw new Error('vendor returned an empty or non-string result')
        }
        return translation
      } catch (err) {
        // Any vendor failure (timeout, 5xx, rate limit) is a contract, not a
        // crash (DD §5.4, AC6): surface a typed domain error. The service will
        // not cache and will not retry the vendor.
        throw translationUnavailable(err)
      }
    },
  }
}
