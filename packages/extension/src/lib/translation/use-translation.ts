// Content-side translation client (DD §4.6). Wraps browser.runtime.sendMessage
// so the content script never does fetch() directly (fetch is the background
// worker's job — DD §4.1/§8).
//
// Owns the stale-response guard (AC 9): every translate() call gets a token;
// resetTranslation() bumps the token so any in-flight response from the previous
// selection is discarded when it eventually resolves.
import { ref } from 'vue'
import type { SupportedLanguageCode } from '@say-again/shared'
import type { TranslateMessage, TranslateMessageResponse } from '../messaging/translate-message'

export type TranslationState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'done'; text: string }
  | { status: 'error' }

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
      translationState.value = { status: 'error' }
      return
    }

    // Stale-response guard: drop the result if selection changed or card was dismissed
    if (token !== currentToken) return

    // Defensive: a missing/undefined response (the background returned `true` but
    // never called sendResponse — e.g. an unrecognized message or a torn-down
    // service worker) must not throw on `.ok`. Optional-chain → falsy → error.
    translationState.value = result?.ok
      ? { status: 'done', text: result.translation }
      : { status: 'error' }
  }

  function resetTranslation(): void {
    currentToken++
    translationState.value = { status: 'idle' }
  }

  return { translationState, translate, resetTranslation }
}
