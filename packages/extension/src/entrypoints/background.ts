import { requestTranslation } from '../lib/translation/request-translation'
import { BACKEND_URL } from '../lib/config'
import type { TranslateMessage } from '../lib/messaging/translate-message'

export default defineBackground(() => {
  // Route translation requests from the content script to POST /translate.
  // Network lives here — never in the content script (DD §4.1, §8, T-26).
  // WXT's OnMessageListenerCallback type requires the listener to return exactly
  // `true` (a `false`/`undefined` return fails typecheck), so we can't scope the
  // open-channel signal to only the `translate` branch. The benign consequence —
  // a non-`translate` message leaves the port briefly open / resolves undefined —
  // is neutralized on the caller side: useTranslation guards an undefined
  // response (`result?.ok`) instead of throwing. No non-translate senders exist
  // today regardless.
  browser.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
    const msg = message as TranslateMessage
    if (msg?.type === 'translate') {
      requestTranslation(
        { fetch: globalThis.fetch.bind(globalThis), baseUrl: BACKEND_URL },
        { text: msg.text, targetLang: msg.targetLang },
      ).then(sendResponse)
    }
    return true
  })
})
