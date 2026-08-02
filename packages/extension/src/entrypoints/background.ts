import { requestTranslation } from '../lib/translation/request-translation'
import { runRetryPass } from '../lib/translation/retry-pending'
import { runSyncPass } from '../lib/sync/sync-engine'
import { postCard, deleteCard, listCards, postReview } from '../lib/sync/cards-api'
import { runMerge } from '../lib/sync/merge-service'
import { bulkUploadCards, mergeProfileSettings } from '../lib/sync/merge-api'
import { getProfile, updateProfile } from '../lib/sync/profile-api'
import { createPortalSession } from '../lib/sync/billing-api'
import { runAuthorized, type AuthedRequestDeps } from '../lib/sync/authed-request'
import { refreshSession, type RefreshResult } from '../lib/sync/refresh-api'
import { performSignOut as runSignOut, type SignOutDeps } from '../lib/sync/sign-out'
import {
  fetchAndCacheProfile as runFetchAndCacheProfile,
  type FetchAndCacheProfileDeps,
} from '../lib/profile/fetch-and-cache-profile'
import {
  patchAndCacheProfile,
  type PatchAndCacheProfileDeps,
} from '../lib/profile/patch-and-cache-profile'
import { BACKEND_URL, STRIPE_PAYMENT_LINK } from '../lib/config'
import type { TranslateMessage, TranslateRetryMessage, TranslateRetryResponse } from '../lib/messaging/translate-message'
import { toSessionView } from '../lib/messaging/auth-message'
import type { AuthMessage, AuthMessageResponse } from '../lib/messaging/auth-message'
import type { UpgradeMessage, UpgradeStartResponse } from '../lib/messaging/upgrade-message'
import type { BillingMessage, BillingManageResponse } from '../lib/messaging/billing-message'
import { toProfileView } from '../lib/messaging/profile-message'
import type { ProfileMessage, ProfilePatchResponse } from '../lib/messaging/profile-message'
import * as cardsRepo from '../lib/storage/cards-repository'
import * as outboxRepo from '../lib/storage/outbox-repository'
import * as authSessionRepo from '../lib/storage/auth-session-repository'
import * as mergedAccountsRepo from '../lib/storage/merged-accounts-repository'
import * as settingsRepo from '../lib/storage/settings-repository'
import * as profileCacheRepo from '../lib/storage/profile-cache-repository'
import * as enabledRepo from '../lib/storage/extension-enabled-repository'
import { applyActionState } from '../lib/toolbar/action-state'
import { getRetryState, setRetryState, clearRetryEntry } from '../lib/storage/translation-retry-repository'
import type { SupportedLanguageCode, GetProfileResponse } from '@say-again/shared'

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

// Single-flight refresh state (AC6): one in-flight POST /auth/refresh shared
// across concurrent authenticated calls. Owned here, in the worker module, and
// handed to runAuthorized via the get/set accessors below.
let inFlightRefresh: Promise<RefreshResult> | null = null

// Sign-out epoch: bumped at the start of every sign-out so work that was already in
// flight cannot write the departed account's data back afterwards. Four readers, all the
// same shape — snapshot before the network call, re-read before the write, drop the write
// silently if it moved: the refreshed session in runAuthorized (the tokens must be gone
// after a Sign out, NFR13), the hydrated card list in runSyncPass, the profile cache in
// fetchAndCacheProfile, and the profile-cache merge in the `profile/patch` handler below
// (the last three: DW-49 / DD-29).
//
// ONE accessor, shared by all four, so there is a single source of truth for the count.
let signOutEpoch = 0
const getSignOutEpoch = () => signOutEpoch

// The ONE refresh-aware request path deps (AC12). Every authenticated worker→Node
// call runs through runAuthorized(authedRequestDeps, ...). The worker owns the
// tokens (NFR13): getSession/setSession are the session repo; refresh calls the
// public POST /auth/refresh; onSessionLost is the involuntary sign-out routine.
const authedRequestDeps: AuthedRequestDeps = {
  getSession: () => authSessionRepo.getSession(),
  setSession: (session) => authSessionRepo.setSession(session),
  refresh: (refreshToken) => refreshSession(apiDeps, refreshToken),
  onSessionLost: () => performSignOut({ involuntary: true }),
  getInFlightRefresh: () => inFlightRefresh,
  setInFlightRefresh: (p) => { inFlightRefresh = p },
  getSignOutEpoch,
}

// Guard against concurrent runSync calls: outboxRepo.watch fires on every
// dequeueOp write, so an N-op flush would otherwise spawn N-1 duplicate passes.
//
// Dropping a request outright is not enough, though: an op enqueued WHILE a pass is
// running (rating a card mid-flush is the common case) would then wait for the next
// alarm — up to a minute of nothing happening for no reason. So a request that arrives
// during a pass is remembered and runs once more afterwards: a trailing coalesce, not
// a queue, so N requests during one pass still cost exactly one extra pass.
let syncInFlight = false
let syncRequestedDuringPass = false

async function runSync() {
  if (syncInFlight) {
    syncRequestedDuringPass = true
    return
  }
  syncInFlight = true
  let passSucceeded = false
  try {
    const result = await runSyncPass({
      getSession: () => authSessionRepo.getSession(),
      getOutbox: () => outboxRepo.getAll(),
      dequeueOp: (op) => outboxRepo.dequeue(op),
      // All authenticated calls flow through runAuthorized (AC12): it re-reads the
      // session and owns the 401 refresh/retry, so the token passed in by the
      // SyncEngine is unused — the wrapper always uses the freshest access token.
      postCard: (_token, card) => runAuthorized(authedRequestDeps, (token) => postCard(apiDeps, token, card)),
      deleteCard: (_token, id) => runAuthorized(authedRequestDeps, (token) => deleteCard(apiDeps, token, id)),
      postReview: (_token, id, state) =>
        runAuthorized(authedRequestDeps, (token) => postReview(apiDeps, token, id, state)),
      listCards: (_token) => runAuthorized(authedRequestDeps, (token) => listCards(apiDeps, token)),
      // Epic 12 (DD-26): a MERGE, not a blind replace. The cloud still decides which
      // cards exist and every non-SRS field, but a card whose local rating is newer
      // keeps its local schedule — otherwise a rating given while the outbox was
      // draining would be rolled back by the very next hydrate.
      applyHydration: (cards) => cardsRepo.mergeFromCloud(cards),
      // DW-49: the pass snapshots this when it starts and re-reads it right before the
      // hydration write, so a Sign out that lands mid-fetch cannot have the departed
      // account's cards written back into local storage after the cache was cleared.
      getSignOutEpoch,
    })

    // Story 4.2 (align-on-403): a create op rejected by the server's free/anon
    // 100-card backstop is dropped and the pass hydrates, so the local list
    // converges to the authoritative cloud list. Every open sidebar picks up the
    // change via the cards-repository storage watch (setAll → onChanged), flips
    // `atLimit` on, and shows the standard limit-reached notice + Upgrade (AC2/AC6)
    // — no dedicated push needed.

    // Only a fully drained pass counts as "the network is healthy right now".
    passSucceeded = result.status === 'flushed'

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
  // An op enqueued WHILE a pass was running (rating a card mid-session is the common
  // case) would otherwise wait for the next alarm. Chase it — but only when the pass
  // that just finished actually drained, and only if something is still queued.
  //
  // Both conditions are load-bearing. Chasing after a FAILED pass is worse than
  // waiting: the ops are still queued (so the "is there work" check always passes),
  // the network or the session is evidently unhealthy, and the immediate retry buys
  // nothing the alarm would not — while on an expiring session it spends another
  // token refresh, and can do so right as a sign-out is landing.
  if (syncRequestedDuringPass) {
    syncRequestedDuringPass = false
    if (passSucceeded) {
      void outboxRepo
        .getAll()
        .then((ops) => {
          if (ops.length > 0) return runSync()
        })
        .catch((err) => console.error('[SayAgain] trailing sync check failed', err))
    }
  }
}

// Sign-in merge (Story 3.5 + 2026-07-21 data-loss fix): bulk-upload the local cards
// and (on the first merge only) non-destructively fill the cloud profile settings.
// Runs BEFORE steady-state runSync so the bulk lands before hydrate. `reuploadIfMerged`
// is true only on an actual sign-in — there the cards are re-uploaded every time so
// signed-out / bulk-imported cards reach the cloud before the authoritative hydrate
// (align-on-403) can wipe them; on a worker revival it's the old cheap no-op once
// merged. Errors never break sign-in — a failed merge stays un-marked (retries next
// time) and the SyncEngine outbox flush still uploads the cards idempotently (AC13).
// Reads local cards/settings directly (not secret, T-26); the token stays inside the
// worker (NFR13).
async function runMergeOnce(opts: { reuploadIfMerged?: boolean } = {}) {
  try {
    const result = await runMerge(
      {
        getSession: () => authSessionRepo.getSession(),
        hasMerged: (userId) => mergedAccountsRepo.hasMerged(userId),
        markMerged: (userId) => mergedAccountsRepo.markMerged(userId),
        getLocalCards: () => cardsRepo.getAll(),
        getLocalSettings: () => settingsRepo.getSettings(),
        // Route the merge's authenticated calls through the same refresh wrapper
        // (AC12) — the "NO token refresh — Story 3.6" note in merge-api is now here.
        bulkUploadCards: (_token, cards) =>
          runAuthorized(authedRequestDeps, (token) => bulkUploadCards(apiDeps, token, cards)),
        mergeProfileSettings: (_token, settings) =>
          runAuthorized(authedRequestDeps, (token) => mergeProfileSettings(apiDeps, token, settings)),
      },
      opts,
    )
    if (result.status === 'failed') {
      console.warn('[SayAgain] sign-in merge failed; will retry on next sign-in')
    }
  } catch (err) {
    console.error('[SayAgain] sign-in merge threw', err)
  }
}

// Down-sync (Story 3.7 AC1): wiring only — the decision lives in
// lib/profile/fetch-and-cache-profile.ts, where a test can reach it. GET /profile goes
// through the ONE refresh-aware path (AC7); the DW-49 sign-out guard reads the same
// single epoch accessor as the other two readers.
const fetchProfileDeps: FetchAndCacheProfileDeps = {
  getProfile: () => runAuthorized(authedRequestDeps, (token) => getProfile(apiDeps, token)),
  getSignOutEpoch,
  setCachedProfile: (profile) => profileCacheRepo.setCachedProfile(profile),
}

function fetchAndCacheProfile(): Promise<GetProfileResponse | null> {
  return runFetchAndCacheProfile(fetchProfileDeps)
}

// Up-sync (Story 3.7 AC3) — wiring only, same as the GET path above: PATCH /profile goes
// out through the ONE refresh-aware wrapper, the cache is the repository, and the DW-49
// guard reads the SAME epoch accessor as the other three readers.
const patchProfileDeps: PatchAndCacheProfileDeps = {
  updateProfile: (settings) =>
    runAuthorized(authedRequestDeps, (token) => updateProfile(apiDeps, token, settings)),
  getCachedProfile: () => profileCacheRepo.getCachedProfile(),
  setCachedProfile: (profile) => profileCacheRepo.setCachedProfile(profile),
  getSignOutEpoch,
}

// Worker-side sign-out deps for the shared, pure performSignOut routine (AC4/7/9,
// AC14). The worker owns the tokens (NFR13); the card cache is cleared via
// cardsRepo.setAll([]); the outbox is cleared so pending ops can't flush under the
// next account (cross-account leak fix, Epic 3 retro 2026-07-02); only
// merged-user-ids is deliberately untouched (Story 3.5 AC6).
const signOutDeps: SignOutDeps = {
  getSession: () => authSessionRepo.getSession(),
  clearSession: () => authSessionRepo.clearSession(),
  clearCardCache: () => cardsRepo.setAll([]),
  clearProfileCache: () => profileCacheRepo.clearCachedProfile(),
  clearOutbox: () => outboxRepo.clear(),
  signOutRemote: async (accessToken) => {
    await fetch(`${BACKEND_URL}/auth/signout`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: '{}',
    })
  },
  broadcastSessionChanged: (reason) => broadcastSessionChanged(reason),
}

function performSignOut(opts: { involuntary: boolean }): Promise<void> {
  // Bump BEFORE clearing so an in-flight refresh's pre-persist check sees it and
  // won't write the refreshed session back over this sign-out (E1).
  signOutEpoch += 1
  return runSignOut(signOutDeps, opts)
}

// The ONLY worker→content push (AC15). Notify every open YouTube tab so its
// sidebar re-pulls auth/get-session. `tabs.query({ url })` works under the
// existing youtube.com host permission (no `tabs` permission needed — Task 0).
// A tab with no content-script listener is fine — swallow the per-tab error.
async function broadcastSessionChanged(reason?: 'expired'): Promise<void> {
  const message: AuthMessage = { type: 'auth/session-changed', reason }
  try {
    const tabs = await browser.tabs.query({ url: '*://*.youtube.com/*' })
    await Promise.all(
      tabs.map((tab) =>
        tab.id === undefined
          ? Promise.resolve()
          : browser.tabs.sendMessage(tab.id, message).catch(() => {}),
      ),
    )
  } catch (err) {
    console.error('[SayAgain] failed to broadcast session change', err)
  }
}

// Put the toolbar icon in step with the stored flag (DD-31, AC-99). Called at every
// worker start and on every change of the flag — never from the click handler, which
// does nothing but flip the value: the badge learns about the flip through the same
// watch the YouTube pages do, from the same source, which is what stops them from
// ever disagreeing.
//
// Badge text and tooltip are BROWSER-process state, not worker state, so a suspended
// and revived service worker does not lose them, while a browser restart does clear
// them. Re-applying at every start is correct under either behaviour and costs one
// storage read.
//
// A read that fails logs and changes nothing, rather than asserting a state it does
// not know: leaving yesterday's correct badge alone beats painting a wrong one, and
// the next trigger (a click, a change, the next worker start) corrects it.
//
// Every projection runs on ONE chain, in the order its trigger arrived, because the
// COMMON case is two of them at once: MV3 evicts an idle worker within seconds, so a
// click on a cold worker starts the worker (which projects the value it reads at
// start) at the same instant as it flips the flag (which projects the new value
// through the watch). Un-serialized, those two are three browser calls each with no
// ordering between them — the worst outcome is not a stale badge but a MIXED one,
// e.g. no badge with the "SayAgain is off" tooltip, which would then sit there until
// the next flip. On one chain the later trigger simply paints last, and since the
// watch fires after the write, the later trigger is always the newer truth.
let actionStateChain: Promise<unknown> = Promise.resolve()

function projectActionState(resolveEnabled: () => boolean | Promise<boolean>): void {
  actionStateChain = actionStateChain
    .then(async () => {
      await applyActionState(browser.action, await resolveEnabled())
    })
    // The stored tail is the CAUGHT promise, so one unreadable projection logs and is
    // forgotten instead of wedging every later one behind a rejection.
    .catch((err) => console.error('[SayAgain] failed to project the toolbar state', err))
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
    const msg = message as
      | TranslateMessage
      | TranslateRetryMessage
      | AuthMessage
      | ProfileMessage
      | UpgradeMessage
      | BillingMessage

    if (msg?.type === 'translate') {
      requestTranslation(
        { fetch: globalThis.fetch.bind(globalThis), baseUrl: BACKEND_URL },
        { text: msg.text, targetLang: msg.targetLang },
      ).then(sendResponse)
    } else if (msg?.type === 'translate/retry') {
      // Manual retry (redesign): a card exhausted its automatic retries and is stuck
      // on "Translating…". Reset its backoff entry, then run an immediate pass — the
      // card is still `pending`, so runPass picks it up. The content sidebar reflects
      // the change reactively (the card drops out of the "failed" set on reset, then
      // fills in or re-fails via the normal path).
      clearRetryEntry(msg.id)
        .then(() => runPass())
        .then(() => sendResponse({ ok: true } satisfies TranslateRetryResponse))
        .catch((err) => {
          console.error('[SayAgain] translate/retry failed', err)
          sendResponse({ ok: false } satisfies TranslateRetryResponse)
        })
    } else if (msg?.type === 'auth/session-established') {
      // Worker is the sole owner of the session token (NFR13, DD §4.1, §8).
      authSessionRepo
        .setSession(msg.session)
        .then(async () => {
          // Respond immediately — the auth page must not block on the merge.
          sendResponse({ ok: true } satisfies AuthMessageResponse)
          // Tell every open YouTube tab to re-pull so the sidebar shows the
          // signed-in header immediately (no reason → no prompt). Sign-in happens
          // on a separate tab, so without this the sidebar would only update on the
          // next re-mount/reload.
          broadcastSessionChanged().catch((err) =>
            console.error('[SayAgain] failed to broadcast sign-in', err),
          )
          // Sign-in merge runs BEFORE steady-state sync so the bulk upload lands
          // before hydrate. reuploadIfMerged: this is an ACTUAL sign-in, so re-upload
          // local cards even for an already-merged account — otherwise cards saved
          // while signed-out (or bulk-imported) would be wiped by the hydrate below.
          await runMergeOnce({ reuploadIfMerged: true })
          // Down-sync the profile AFTER the merge fills the cloud from local, so
          // the cache holds the merged settings + real subscription (AC1/AC9).
          await fetchAndCacheProfile()
          // Flush any outbox ops that accumulated while the user was anonymous.
          runSync()
        })
        .catch((err) => {
          console.error('[SayAgain] failed to store session', err)
          sendResponse({ ok: false, error: String(err) } satisfies AuthMessageResponse)
        })
    } else if (msg?.type === 'auth/signout') {
      // Explicit sign-out (AC4): revoke server-side + clear session + clear the
      // card cache + broadcast — the shared performSignOut routine.
      performSignOut({ involuntary: false })
        .then(() => {
          sendResponse({ ok: true } satisfies AuthMessageResponse)
        })
        .catch((err) => {
          console.error('[SayAgain] sign-out failed', err)
          sendResponse({ ok: false, error: String(err) } satisfies AuthMessageResponse)
        })
    } else if (msg?.type === 'auth/open-auth-page') {
      // The sidebar (content script) has no browser.tabs — the worker opens the
      // auth page on its behalf (AC1/AC16, replacing the deleted popup's role).
      browser.tabs
        .create({ url: browser.runtime.getURL('/auth.html') })
        .then(() => sendResponse({ ok: true } satisfies AuthMessageResponse))
        .catch((err) => {
          console.error('[SayAgain] failed to open auth page', err)
          sendResponse({ ok: false, error: String(err) } satisfies AuthMessageResponse)
        })
    } else if (msg?.type === 'upgrade/start') {
      // Assemble the Payment Link in the WORKER only (AC10, NFR13): session.user.id
      // lives solely in the worker-owned session; the sidebar's SessionView has no
      // id. Append ?client_reference_id=<id> so 4.1's webhook resolves the payer.
      if (!STRIPE_PAYMENT_LINK) {
        // Unset build var (AC12): open NOTHING; surface a non-blocking error. Never
        // construct/open a malformed URL.
        console.error('[SayAgain] upgrade/start: STRIPE_PAYMENT_LINK is unset')
        sendResponse({ ok: false, reason: 'unavailable' } satisfies UpgradeStartResponse)
      } else {
        authSessionRepo
          .getSession()
          .then(async (session) => {
            if (session) {
              // Signed-in (AC3): open the Payment Link tab directly. External https
              // URL — no getURL; tabs.create to an external URL needs no `tabs`
              // permission under the current manifest. Build via the URL API so a
              // Payment Link that already carries a query string (e.g. ?locale=en)
              // keeps it: a naive `?...` concatenation would double the `?` and Stripe
              // would drop client_reference_id, silently breaking the payer→user
              // resolution (4.1's webhook). searchParams.set also value-encodes the id.
              // A malformed configured link throws here → caught below → non-blocking
              // error, never a broken tab.
              const url = new URL(STRIPE_PAYMENT_LINK)
              url.searchParams.set('client_reference_id', session.user.id)
              await browser.tabs.create({ url: url.toString() })
              sendResponse({ ok: true } satisfies UpgradeStartResponse)
            } else {
              // Signed-out (AC4/AC11): open the auth page (reuse the open-auth-page
              // logic) and tell the sidebar to hold the one-shot pendingUpgrade
              // intent — it re-issues upgrade/start once on auth/session-changed.
              await browser.tabs.create({ url: browser.runtime.getURL('/auth.html') })
              sendResponse({ ok: false, reason: 'signed-out' } satisfies UpgradeStartResponse)
            }
          })
          .catch((err) => {
            console.error('[SayAgain] upgrade/start failed', err)
            sendResponse({ ok: false, reason: 'error' } satisfies UpgradeStartResponse)
          })
      }
    } else if (msg?.type === 'auth/get-session') {
      // Sanitized pull (AC10, NFR13): toSessionView returns ONLY signedIn/email/
      // isPro — the tokens NEVER leave the worker. isPro is now data-driven (AC9):
      // sourced from the cached profile's subscription_status.
      Promise.all([authSessionRepo.getSession(), profileCacheRepo.getCachedProfile()])
        .then(([session, cached]) => {
          sendResponse(toSessionView(session, cached?.subscription_status))
        })
        .catch((err) => {
          console.error('[SayAgain] get-session failed', err)
          sendResponse(toSessionView(null))
        })
    } else if (msg?.type === 'profile/get') {
      // Profile down-sync pull (AC1/AC2/AC4). For a signed-in caller, trigger a
      // fresh GET /profile through runAuthorized (AC7): on success return the fresh
      // view (editable, cache refreshed); on network/503 failure return the cached
      // view read-only (AC2/AC4). Anonymous → the always-editable local view.
      authSessionRepo
        .getSession()
        .then(async (session) => {
          if (!session) {
            sendResponse(toProfileView(null, null, null))
            return
          }
          try {
            const fresh = await fetchAndCacheProfile()
            const cached = fresh ? null : await profileCacheRepo.getCachedProfile()
            sendResponse(toProfileView(session, cached, fresh))
          } catch (err) {
            // We KNOW the caller is signed in — a storage hiccup must not collapse
            // them to the anonymous editable view (which would re-enable edits and
            // read LOCAL settings). Return the signed-in read-only view instead.
            console.error('[SayAgain] profile/get read failed', err)
            sendResponse(toProfileView(session, null, null))
          }
        })
        .catch((err) => {
          console.error('[SayAgain] profile/get failed', err)
          sendResponse(toProfileView(null, null, null))
        })
    } else if (msg?.type === 'profile/patch') {
      // Profile up-sync (AC3): the decision — PATCH, then merge into the cache under the
      // sign-out guard (DD-29 / DW-49) — lives in lib/profile/patch-and-cache-profile.ts,
      // where a test can reach it. Here: parse the message, call it, answer. On failure
      // it returns the code so the store reverts + goes read-only (AC4).
      // subscription_status is never sent.
      const settings = { native_language: msg.native_language, hover_to_pause: msg.hover_to_pause }
      patchAndCacheProfile(patchProfileDeps, settings)
        .then((response) => {
          sendResponse(response satisfies ProfilePatchResponse)
        })
        .catch((err) => {
          console.error('[SayAgain] profile/patch failed', err)
          sendResponse({ ok: false, code: 'internal' } satisfies ProfilePatchResponse)
        })
    } else if (msg?.type === 'billing/manage') {
      // Open the Stripe Customer Portal (Story 4.3, AC2). Pro-only item → the caller
      // is always signed in, so runAuthorized has a session (no signed-out branch,
      // unlike upgrade/start). The portal URL is minted by the backend from the
      // JWT-resolved stripe_customer_id (NFR13) — the sidebar never sees the id.
      runAuthorized(authedRequestDeps, (token) => createPortalSession(apiDeps, token))
        .then(async (result) => {
          if (result.ok) {
            // External https billing.stripe.com URL — tabs.create needs no `tabs`
            // permission under the current manifest (same as upgrade/start's tab).
            await browser.tabs.create({ url: result.url })
            sendResponse({ ok: true } satisfies BillingManageResponse)
          } else {
            // Map the failure code → a reason (AC14): a 404 is a rare pro-user edge
            // (data drift / a cancel racing the click) surfaced as a non-blocking
            // notice with no tab; a transient 503/network/refresh-unreachable is
            // 'unavailable' (all retryable — a lingering `unauthenticated` here means
            // runAuthorized couldn't refresh, e.g. the backend is unreachable, NOT a
            // real sign-out); the rest are a generic 'error'. Never open a broken tab.
            const reason: 'not_found' | 'unavailable' | 'error' =
              result.code === 'not_found'
                ? 'not_found'
                : result.code === 'service_unavailable' ||
                    result.code === 'network_error' ||
                    result.code === 'unauthenticated'
                  ? 'unavailable'
                  : 'error'
            sendResponse({ ok: false, reason } satisfies BillingManageResponse)
          }
        })
        .catch((err) => {
          console.error('[SayAgain] billing/manage failed', err)
          sendResponse({ ok: false, reason: 'error' } satisfies BillingManageResponse)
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

  // The toolbar icon IS the on/off switch (DD-31). The click handler does exactly one
  // thing — flip the one flag — and deliberately does not touch the badge: everything
  // visible, here and in every open YouTube tab, is a projection of the stored value,
  // delivered by the watch below and by the content script's own watch. Two ways of
  // saying the same thing is how a badge and a page end up disagreeing.
  //
  // It never looks at tabs, which is exactly why AC-98's last clause holds: clicking
  // from a non-YouTube tab (or with no YouTube tab open at all) flips the state just
  // the same, and the open YouTube tabs react to that flip like any other.
  // Registered synchronously at the top level so a revived worker re-binds it before
  // the click that woke it is delivered (MV3 lifecycle, as with the listeners above).
  browser.action.onClicked.addListener(() => {
    enabledRepo
      .toggleEnabled()
      .catch((err) => console.error('[SayAgain] toolbar toggle failed', err))
  })

  // Registered mainly for its REGISTRATION side effect: a profile start fires
  // onStartup and therefore starts this worker, which is what makes the badge correct
  // after a browser restart at all (a restart clears badge text and tooltip). The
  // handler itself is the same idempotent projection every other trigger runs.
  browser.runtime.onStartup.addListener(() => {
    projectActionState(() => enabledRepo.getEnabled())
  })

  // The worker's own projection of the flag: this is what updates the badge after a
  // click, in the very context that wrote the value (an item watch fires everywhere,
  // including the writer — the outbox watch above already relies on that). The value
  // the watch carries is used as it is: it comes from the change event itself, so it
  // is newer than anything a read started earlier could return.
  enabledRepo.watch((enabled) => {
    projectActionState(() => enabled)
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
  // Down-sync the profile (AC1) between the merge and the sync flush so a revived
  // worker re-primes the profile cache (isPro + settings) from the cloud; it is a
  // cheap no-op when signed out (runAuthorized short-circuits).
  runMergeOnce()
    .then(() => fetchAndCacheProfile())
    .then(() => runSync())

  // Every worker start re-applies the toolbar indicator (DD-31): an install, an
  // update, a disable/enable, a browser restart and an eviction-plus-revival all ARE
  // worker starts, so nothing else needs its own hook. Floating and un-awaited, and
  // last in the body, so it cannot delay the synchronous listener registrations above
  // — the MV3 rule this file obeys throughout.
  projectActionState(() => enabledRepo.getEnabled())
})
