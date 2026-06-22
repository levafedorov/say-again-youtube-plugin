// Pure, injectable background fetch logic (DD §4.1, §8, DD-11). Network lives
// here in the background worker — never in the content script or a store.
// Takes fetch + baseUrl so it unit-tests without a real network.
import {
  TranslateRequestSchema,
  type SupportedLanguageCode,
  type TranslateResponse,
} from '@say-again/shared'
import type { ApiError, ErrorCode } from '@say-again/shared'
import type { TranslateMessageResponse } from '../messaging/translate-message'

export interface TranslationDeps {
  fetch: typeof globalThis.fetch
  baseUrl: string
}

export async function requestTranslation(
  deps: TranslationDeps,
  req: { text: string; targetLang: SupportedLanguageCode },
): Promise<TranslateMessageResponse> {
  // Validate with the shared schema before sending — validation_failed should
  // never round-trip (DD §4.9), but guards against accidental mis-calls.
  const parsed = TranslateRequestSchema.safeParse(req)
  if (!parsed.success) {
    return { ok: false, code: 'validation_failed' }
  }

  try {
    const res = await deps.fetch(`${deps.baseUrl}/translate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(parsed.data),
    })

    const json: unknown = await res.json()

    if (res.ok) {
      // Validate the success shape too (symmetry with the request-side safeParse):
      // a 200 with a missing/empty `translation` must not render a blank "done"
      // card. Treat a malformed success body as unavailable (retryable in 2.3).
      const translation = (json as TranslateResponse)?.translation
      if (typeof translation === 'string' && translation.length > 0) {
        return { ok: true, translation }
      }
      return { ok: false, code: 'translation_unavailable' }
    }

    const code = (json as ApiError)?.error?.code ?? 'internal'
    return { ok: false, code: code as ErrorCode }
  } catch {
    return { ok: false, code: 'network_error' }
  }
}
