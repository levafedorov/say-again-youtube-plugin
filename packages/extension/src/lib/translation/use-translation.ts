// Content-side translation client (DD §4.6). Wraps browser.runtime.sendMessage
// so the content script never does fetch() directly (fetch is the background
// worker's job — DD §4.1/§8).
//
// Owns the stale-response guard (AC 9): every translate() call gets a token;
// resetTranslation() bumps the token so any in-flight response from the previous
// selection is discarded when it eventually resolves.
import { ref } from 'vue'
import type { ErrorCode, SupportedLanguageCode } from '@say-again/shared'
import type { TranslateMessage, TranslateMessageResponse } from '../messaging/translate-message'

export type TranslationState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'done'; text: string }
  // `code` lets callers tell a connectivity failure (network / 503 → we're offline)
  // apart from a content failure (e.g. validation) — used for the anonymous offline hint.
  | { status: 'error'; code?: ErrorCode | 'network_error' }

export function useTranslation() {
  const translationState = ref<TranslationState>({ status: 'idle' })
  let currentToken = 0

  async function translate(text: string, targetLang: SupportedLanguageCode): Promise<void> {
    const token = ++currentToken
    translationState.value = { status: 'loading' }

    let result: TranslateMessageResponse
    try {
      const msg: TranslateMessage = { type: 'translate', text, targetLang }
      result = (await browser.runtime.sendMessage(msg)) as TranslateMessageResponse
    } catch {
      if (token !== currentToken) return
      // A thrown sendMessage (worker torn down / unreachable) is a connectivity failure.
      translationState.value = { status: 'error', code: 'network_error' }
      return
    }

    // Stale-response guard: drop the result if selection changed or card was dismissed
    if (token !== currentToken) return

    // Defensive: a missing/undefined response (the background returned `true` but
    // never called sendResponse — e.g. an unrecognized message or a torn-down
    // service worker) must not throw on `.ok`. Optional-chain → falsy → error.
    translationState.value = result?.ok
      ? { status: 'done', text: result.translation }
      : { status: 'error', code: result?.code }
  }

  function resetTranslation(): void {
    currentToken++
    translationState.value = { status: 'idle' }
  }

  // Story 8.2 (FR29/T-59): show an already-stored translation with NO request.
  // Bumps the token so any in-flight translate response resolving later is discarded
  // (same stale-response discipline as resetTranslation).
  function presetTranslation(text: string): void {
    currentToken++
    translationState.value = { status: 'done', text }
  }

  return { translationState, translate, resetTranslation, presetTranslation }
}
