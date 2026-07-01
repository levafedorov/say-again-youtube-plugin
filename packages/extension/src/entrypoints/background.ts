import { requestTranslation } from '../lib/translation/request-translation'
import { runRetryPass } from '../lib/translation/retry-pending'
import { runSyncPass } from '../lib/sync/sync-engine'
import { postCard, deleteCard, listCards } from '../lib/sync/cards-api'
import { runMerge } from '../lib/sync/merge-service'
import { bulkUploadCards, mergeProfileSettings } from '../lib/sync/merge-api'
import { BACKEND_URL } from '../lib/config'
import type { TranslateMessage } from '../lib/messaging/translate-message'
import type { AuthMessage, AuthMessageResponse } from '../lib/messaging/auth-message'
import * as cardsRepo from '../lib/storage/cards-repository'
import * as outboxRepo from '../lib/storage/outbox-repository'
import * as authSessionRepo from '../lib/storage/auth-session-repository'
import * as mergedAccountsRepo from '../lib/storage/merged-accounts-repository'
import * as settingsRepo from '../lib/storage/settings-repository'
import { getRetryState, setRetryState } from '../lib/storage/translation-retry-repository'
import type { SupportedLanguageCode } from '@say-again/shared'

const TRANSLATION_RETRY_ALARM = 'translation-retry'
const SYNC_ALARM = 'cards-sync'

// Create a 1-min repeating alarm when there is pending work; clear it when done.
// `create()` with the same name replaces any existing alarm (no duplicates).
// periodInMinutes:1 is the portable minimum — Chrome MV3 clamps sub-minute,
// Firefox min is also ~1 min (MV3 lifecycle rules, Dev Notes).
async function ensureAlarm() {
  const alarms = await browser.alarms.getAll()
  if (!alarms.some((a) => a.name === TRANSLATION_RETRY_ALARM)) {
    await browser.alarms.create(TRANSLATION_RETRY_ALARM, { periodInMinutes: 1 })
  }
}

async function clearAlarm() {
  await browser.alarms.clear(TRANSLATION_RETRY_ALARM)
}

// Sync alarm: drive periodic card sync independently of translation-retry.
async function ensureSyncAlarm() {
  const alarms = await browser.alarms.getAll()
  if (!alarms.some((a) => a.name === SYNC_ALARM)) {
    await browser.alarms.create(SYNC_ALARM, { periodInMinutes: 1 })
  }
}

async function clearSyncAlarm() {
  await browser.alarms.clear(SYNC_ALARM)
}

const apiDeps = { fetch: globalThis.fetch.bind(globalThis), baseUrl: BACKEND_URL }

// Guard against concurrent runSync calls: outboxRepo.watch fires on every
// dequeueOp write, so an N-op flush would otherwise spawn N-1 duplicate passes.
let syncInFlight = false

async function runSync() {
  if (syncInFlight) return
  syncInFlight = true
  try {
    const result = await runSyncPass({
      getSession: () => authSessionRepo.getSession(),
      getOutbox: () => outboxRepo.getAll(),
      dequeueOp: (op) => outboxRepo.dequeue(op),
      postCard: (token, card) => postCard(apiDeps, token, card),
      deleteCard: (token, id) => deleteCard(apiDeps, token, id),
      listCards: (token) => listCards(apiDeps, token),
      applyHydration: (cards) => cardsRepo.setAll(cards),
    })

    if (result.status === 'inactive') {
      await clearSyncAlarm()
    } else {
      await ensureSyncAlarm()
    }
  } catch (err) {
    console.error('[SayAgain] sync pass failed', err)
  } finally {
    syncInFlight = false
  }
}

// First-sign-in merge (Story 3.5): bulk-upload the anonymous local cards and
// non-destructively fill the cloud profile settings, exactly once per account.
// Runs on session-established BEFORE steady-state runSync so the once-guard is
// set and the bulk lands before hydrate. Errors never break sign-in — a failed
// merge stays un-marked (retries next time) and the SyncEngine outbox flush
// still uploads the cards idempotently (AC13). Reads local cards/settings
// directly (not secret, T-26); the token stays inside the worker (NFR13).
async function runMergeOnce() {
  try {
    const result = await runMerge({
      getSession: () => authSessionRepo.getSession(),
      hasMerged: (userId) => mergedAccountsRepo.hasMerged(userId),
      markMerged: (userId) => mergedAccountsRepo.markMerged(userId),
      getLocalCards: () => cardsRepo.getAll(),
      getLocalSettings: () => settingsRepo.getSettings(),
      bulkUploadCards: (token, cards) => bulkUploadCards(apiDeps, token, cards),
      mergeProfileSettings: (token, settings) =>
        mergeProfileSettings(apiDeps, token, settings),
    })
    if (result.status === 'failed') {
      console.warn('[SayAgain] first-sign-in merge failed; will retry on next sign-in')
    }
  } catch (err) {
    console.error('[SayAgain] first-sign-in merge threw', err)
  }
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
    updateCard: async (id, patch) => {
      await cardsRepo.update(id, patch)
      // When a translation completes, re-enqueue the updated card so the cloud
      // record gets the translation too (the initial POST sent translation:null).
      // coalesce() replaces any still-pending create(null) with create(translated).
      if (patch.translation_status === 'done') {
        const cards = await cardsRepo.getAll()
        const card = cards.find((c) => c.id === id)
        if (card) {
          outboxRepo.enqueue({ kind: 'create', card }).catch((err) => {
              console.warn('[SayAgain] re-enqueue after translation failed', err)
            })
        }
      }
    },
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
        .then(async () => {
          // Respond immediately — the auth page must not block on the merge.
          sendResponse({ ok: true } satisfies AuthMessageResponse)
          // First-sign-in merge runs once per account BEFORE steady-state sync
          // so the once-guard is set and the bulk upload lands before hydrate.
          await runMergeOnce()
          // Flush any outbox ops that accumulated while the user was anonymous.
          runSync()
        })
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
    if (alarm.name === SYNC_ALARM) {
      runSync()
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

  // Outbox watch: run a sync pass immediately when a new op is enqueued (AC6).
  // Registered synchronously so a revived worker re-binds it (MV3 lifecycle).
  outboxRepo.watch((ops) => {
    if (ops.length > 0) {
      runSync()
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

  // On startup (worker revival): re-attempt the first-sign-in merge if it never
  // completed, then flush the outbox and hydrate (AC6/AC7). runMergeOnce is
  // internally guarded by session presence + the per-account hasMerged flag, so
  // this is a cheap no-op once merged or when signed out. It covers a merge that
  // failed at sign-in, or was cut off when MV3 terminated the worker right after
  // the session-established response — which would otherwise not retry until the
  // next explicit sign-in (AC12: "retries on a later sign-in/wake-up"). Runs
  // before the sync flush so a recovered settings merge lands before hydrate.
  runMergeOnce().then(() => runSync())
})
