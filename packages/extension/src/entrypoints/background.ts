import { requestTranslation } from '../lib/translation/request-translation'
import { runRetryPass } from '../lib/translation/retry-pending'
import { BACKEND_URL } from '../lib/config'
import type { TranslateMessage } from '../lib/messaging/translate-message'
import type { AuthMessage, AuthMessageResponse } from '../lib/messaging/auth-message'
import * as cardsRepo from '../lib/storage/cards-repository'
import * as authSessionRepo from '../lib/storage/auth-session-repository'
import { getRetryState, setRetryState } from '../lib/storage/translation-retry-repository'
import type { SupportedLanguageCode } from '@say-again/shared'

// Alarm name constant — consistent across `create`, `onAlarm`, and tests.
const TRANSLATION_RETRY_ALARM = 'translation-retry'

// Create a 1-min repeating alarm when there is pending work; clear it when done.
// `create()` with the same name replaces any existing alarm (no duplicates).
// periodInMinutes:1 is the portable minimum — Chrome MV3 clamps sub-minute,
// Firefox min is also ~1 min (MV3 lifecycle rules, Dev Notes).
async function ensureAlarm() {
  const alarms = await browser.alarms.getAll()
  if (!alarms.some((a) => a.name === TRANSLATION_RETRY_ALARM)) {
    browser.alarms.create(TRANSLATION_RETRY_ALARM, { periodInMinutes: 1 })
  }
}

async function clearAlarm() {
  await browser.alarms.clear(TRANSLATION_RETRY_ALARM)
}

async function runPass() {
  const { pendingRemaining } = await runRetryPass({
    getPendingCards: async () => {
      const all = await cardsRepo.getAll()
      return all.filter((c) => c.translation_status === 'pending')
    },
    requestTranslation: (req) =>
      requestTranslation(
        { fetch: globalThis.fetch.bind(globalThis), baseUrl: BACKEND_URL },
        { text: req.text, targetLang: req.targetLang as SupportedLanguageCode },
      ),
    updateCard: cardsRepo.update,
    getRetryState,
    setRetryState,
    now: () => Date.now(),
  })

  if (pendingRemaining === 0) {
    await clearAlarm()
  } else {
    await ensureAlarm()
  }
}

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
  // Single onMessage listener: handles both translate and auth messages (AC12).
  // Returning `true` keeps the response channel open for async replies.
  browser.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
    const msg = message as TranslateMessage | AuthMessage

    if (msg?.type === 'translate') {
      requestTranslation(
        { fetch: globalThis.fetch.bind(globalThis), baseUrl: BACKEND_URL },
        { text: msg.text, targetLang: msg.targetLang },
      ).then(sendResponse)
    } else if (msg?.type === 'auth/session-established') {
      // Worker is the sole owner of the session token (NFR13, DD §4.1, §8).
      authSessionRepo
        .setSession(msg.session)
        .then(() => sendResponse({ ok: true } satisfies AuthMessageResponse))
        .catch((err) => {
          console.error('[SayAgain] failed to store session', err)
          sendResponse({ ok: false, error: String(err) } satisfies AuthMessageResponse)
        })
    } else if (msg?.type === 'auth/signout') {
      // Best-effort server-side revoke; local clear always happens.
      // Card-cache clear is Story 3.6 (scope fence).
      authSessionRepo
        .getSession()
        .then(async (session) => {
          if (session) {
            try {
              await fetch(`${BACKEND_URL}/auth/signout`, {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${session.accessToken}`,
                  'Content-Type': 'application/json',
                },
                body: '{}',
              })
            } catch (err) {
              console.error('[SayAgain] sign-out network call failed (clearing locally anyway)', err)
            }
          }
          await authSessionRepo.clearSession()
          sendResponse({ ok: true } satisfies AuthMessageResponse)
        })
        .catch((err) => {
          console.error('[SayAgain] sign-out failed', err)
          sendResponse({ ok: false, error: String(err) } satisfies AuthMessageResponse)
        })
    } else {
      // Unknown message type — respond immediately so the caller doesn't hang waiting for the port.
      sendResponse(undefined)
    }

    return true
  })

  // Alarm listener — registered synchronously so a revived MV3 worker re-attaches
  // it on every wake-up (MV3 lifecycle rules, Dev Notes; AC 5).
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === TRANSLATION_RETRY_ALARM) {
      runPass().catch((err) => console.error('[SayAgain] retry pass failed', err))
    }
  })

  // Opportunistic immediate retry: when the card list changes and any pending card
  // exists (e.g. a fresh content-script save), run a pass right away rather than
  // only arming the 1-min alarm — so the translation fills in promptly instead of
  // waiting up to a full period. runPass() re-arms or clears the alarm based on
  // what is left. When no pending work remains, clear the alarm. Registered
  // synchronously so a revived worker re-binds it (AC 5).
  cardsRepo.watch((cards) => {
    const hasPending = cards.some((c) => c.translation_status === 'pending')
    if (hasPending) {
      runPass().catch((err) => console.error('[SayAgain] watch-triggered retry pass failed', err))
    } else {
      clearAlarm().catch((err) => console.error('[SayAgain] clearAlarm failed', err))
    }
  })

  // On startup (worker revival, AC 5 — rebuild from storage): if pending work
  // exists, run a pass IMMEDIATELY rather than only arming the alarm. `alarms.create`
  // does not fire right away, so arming alone makes the user wait up to a full
  // period after a revival (e.g. right after the backend recovers). runPass()
  // re-arms or clears the alarm based on what is left to retry.
  cardsRepo
    .getAll()
    .then((cards) => {
      if (cards.some((c) => c.translation_status === 'pending')) {
        return runPass()
      }
    })
    .catch((err) => console.error('[SayAgain] startup retry check failed', err))
})
