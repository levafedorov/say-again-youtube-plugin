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
  /** Raised when the backend answered 200 with a body that does not match the
   *  contract (SRS §4.19's `backend_contract_mismatch`). Injected, not imported, for the
   *  same reason as in `cards-api.ts`: this module must stay free of the storage layer
   *  so it unit-tests with nothing but a fake `fetch`. */
  onContractMismatch?: () => void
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
      // A 200 with a missing or empty `translation` is the contract broken, not the
      // vendor being unavailable — the user still gets the retryable outcome below,
      // but it is counted as `backend_contract_mismatch` (SRS §4.19, `error_occurred`). The body itself is
      // never reported: it is a translation, i.e. exactly what AC-102 forbids.
      deps.onContractMismatch?.()
      return { ok: false, code: 'translation_unavailable' }
    }

    const code = (json as ApiError)?.error?.code ?? 'internal'
    return { ok: false, code: code as ErrorCode }
  } catch {
    return { ok: false, code: 'network_error' }
  }
}
