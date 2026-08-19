import { requestTranslation } from '../lib/translation/request-translation'
import { runRetryPass } from '../lib/translation/retry-pending'
import { createSingleFlight } from '../lib/single-flight'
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
import * as analyticsQueueRepo from '../lib/storage/analytics-queue-repository'
import { getInstallId } from '../lib/storage/install-id-repository'
import { recordActivation } from '../lib/storage/activation-log-repository'
import { claimActivation } from '../lib/storage/activation-claim-repository'
import { createActivateOnce, type ActivationTrigger } from '../lib/install/activate-once'
import { createAnalyticsFlusher } from '../lib/analytics/drain'
import { registerUninstallUrl } from '../lib/analytics/uninstall-url'
import {
  declareAnalyticsWriter,
  receiveAnalyticsEvent,
  track,
  trackError,
} from '../lib/analytics/track'
import type { AnalyticsTrackMessage } from '../lib/messaging/analytics-message'
import { createActionProjection } from '../lib/toolbar/action-projection'
import {
  activateOpenTabs,
  type ActivateOpenTabsDeps,
  type DeclaredContentScript,
} from '../lib/install/activate-open-tabs'
import { resolveActionSurface } from '../lib/toolbar/action-state'
import { getRetryState, setRetryState, clearRetryEntry } from '../lib/storage/translation-retry-repository'
import type { SupportedLanguageCode, GetProfileResponse } from '@say-again/shared'

// AC-110 — `local:analyticsQueue` has exactly one writer, and this is it. Declared at
// module scope, before any listener can fire, so a `trackError` raised by the very first
// thing this worker does already appends instead of messaging a receiver that is itself.
// `track` would auto-detect the same answer (a service worker has no `window`); saying it
// here means the production answer is stated rather than inferred.
declareAnalyticsWriter()

// The moment this worker began, captured at module scope so it is the earliest thing this file
// knows. Its only consumer is the activation record's `msSinceWorkerStart` (DD-34). A Reload or an
// update starts a FRESH worker, so the delta between this and the activation finishing is
// effectively the delay between the user's action and the injection landing — the measurement that
// "the interface arrived fifteen seconds late" needs, and the one no console line could ever have
// given, because the console that would show it is destroyed by the very event being timed.
const WORKER_STARTED_AT = Date.now()

const TRANSLATION_RETRY_ALARM = 'translation-retry'
const SYNC_ALARM = 'cards-sync'
const ANALYTICS_ALARM = 'analytics-flush'

/** Events raised somewhere the product will not wake the worker again on its own — the
 *  welcome tab, and the install itself. They get a drain of their own rather than waiting
 *  for an action that may never come. */
const NEEDS_OWN_FLUSH: ReadonlySet<string> = new Set([
  'extension_installed',
  'welcome_opened',
  'welcome_language_chosen',
  'welcome_cta_clicked',
])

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

// Analytics flush alarm: armed ONLY when a drain leaves the queue non-empty and cleared
// when it empties — `ensureSyncAlarm`/`clearSyncAlarm`'s exact shape, so it is a retry
// and not a poll. Nothing nudges the worker per event: the drain rides on the wakes the
// product was going to make anyway (`outboxRepo.watch` and `cardsRepo.watch` already
// wake it on every save, delete and rating), and this alarm exists only for the case
// where the queue could not be emptied.
async function ensureAnalyticsAlarm() {
  const alarms = await browser.alarms.getAll()
  if (!alarms.some((a) => a.name === ANALYTICS_ALARM)) {
    await browser.alarms.create(ANALYTICS_ALARM, { periodInMinutes: 1 })
  }
}

async function clearAnalyticsAlarm() {
  await browser.alarms.clear(ANALYTICS_ALARM)
}

// The ONE place the extension sends analytics and the ONE place the install id is read
// (DD-32). Everything inside is best-effort and silent: analytics can never break the
// product (AC-107), so it swallows every failure, including its own alarm bookkeeping.
//
// SINGLE-FLIGHT, the same as `runSync`'s `syncInFlight` below and for the same reason.
// Three triggers call this — worker start, the end of every sync pass, and the flush
// alarm — and two of them overlap precisely on RECOVERY: a save wakes the worker at the
// moment the retry alarm fires. Because `takeBatch` is a peek (nothing leaves the queue
// until the backend has taken it, AC-106), two overlapping drains would read the SAME head
// of the queue and both send it. Measured in the harness on 2026-08-02: two events, four
// FORWARDED — the vendor then discards the duplicate, because both forwards carry the same
// stored `uuid` (AC-106, DD-32). What the overlap costs is the requests, not the counts; a
// note here used to claim a genuine double count and was wrong (corrected 2026-08-03).
//
// The guard itself lives in `lib/analytics/drain.ts`, behind the same injected seam the
// drain takes, so the overlap it exists for is reachable by a unit test. Inside this
// entrypoint nothing could test it — the same reason `projectActionState`'s chain lives
// in `lib/toolbar/action-projection.ts`.
const flushAnalytics = createAnalyticsFlusher({
  fetch: globalThis.fetch.bind(globalThis),
  baseUrl: BACKEND_URL,
  getInstallId,
  takeBatch: (opts) => analyticsQueueRepo.takeBatch(opts),
  dropSent: (count) => analyticsQueueRepo.dropSent(count),
  getQueueSize: () => analyticsQueueRepo.size(),
  armRetry: ensureAnalyticsAlarm,
  clearRetry: clearAnalyticsAlarm,
})

const apiDeps = {
  fetch: globalThis.fetch.bind(globalThis),
  baseUrl: BACKEND_URL,
  // A 2xx whose body does not match the shared contract (SRS §4.19, `error_occurred`). Bounded per worker
  // lifetime per code inside `trackError`, so a backend that starts answering nonsense
  // cannot turn every sync pass into an event.
  onContractMismatch: () => trackError('backend_contract_mismatch'),
}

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
      // DD-41: the fourth hydration guard. The flag is per-account, so the session is
      // read HERE rather than handed down — the pass has no business knowing user ids
      // (NFR13). With no session the pass has already returned 'inactive' long before
      // this is called, so `false` is the honest answer for the impossible case.
      isUploadPending: async () => {
        const session = await authSessionRepo.getSession()
        return session ? mergedAccountsRepo.isUploadPending(session.user.id) : false
      },
    })

    // Story 4.2 (align-on-403): a create op rejected by the server's free/anon
    // 100-card backstop is dropped and the pass hydrates, so the local list
    // converges to the authoritative cloud list. Every open sidebar picks up the
    // change via the cards-repository storage watch (setAll → onChanged), flips
    // `atLimit` on, and shows the standard limit-reached notice + Upgrade (AC2/AC6)
    // — no dedicated push needed.

    // Only a fully drained pass counts as "the network is healthy right now".
    passSucceeded = result.status === 'flushed'

    // NOT instrumented here, and the reason is worth keeping (review finding,
    // 2026-08-02). `status: 'partial'` means only `failedCount > 0`, and the ordinary
    // way to reach it is being OFFLINE with something in the outbox — every op takes a
    // `network_error` and the pass ends partial. A signed-in user on a train would then
    // raise one `error_occurred` per minute for as long as they are offline: the sync
    // alarm re-arms on a partial pass and wakes the worker every minute, and a fresh
    // worker is a fresh module, so `ERROR_EVENTS_PER_CODE` resets with it and never
    // bounds anything. Within a few hours the 200-slot queue holds nothing but
    // `sync_pass_failed`, having dropped every real event to make room — the exact
    // failure the bound was invented to prevent.
    //
    // Counting the ordinary partial pass IS worth doing and is NOT done. It needs a reason
    // from `runSyncPass` (offline / server refused / auth) that `SyncPassResult` does not
    // carry today, and adding one is a change to the sync contract rather than to
    // instrumentation. So `sync_pass_failed` counts the THROWN failure below and nothing
    // else, and the ordinary partial pass is a declared gap in SRS §4.19's `error_occurred`
    // coverage rather than an oversight.
    if (result.status === 'inactive') {
      await clearSyncAlarm()
    } else {
      await ensureSyncAlarm()
    }
  } catch (err) {
    console.error('[SayAgain] sync pass failed', err)
    // The code only — never `err`. Today's error text carries card ids and URLs, which
    // is exactly what a free-text analytics field would ship to a vendor (SRS §4.19, `error_occurred`).
    trackError('sync_pass_failed')
  } finally {
    syncInFlight = false
  }

  // Drain at the end of every pass (DD-32). This is the wake the product was going to
  // make anyway — a save, a delete or a rating woke the worker through `outboxRepo.watch`
  // — so the events raised by that same action travel out on it, and the wait between
  // raising an event and sending it is close to zero in practice. Floating and
  // un-awaited: nothing about the user's sync may wait on telemetry.
  void flushAnalytics()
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
        // DD-41: the durable "this account's cards are not all in the cloud" flag.
        // Set before the first chunk, cleared after the last one succeeds; while it is
        // set, runSyncPass refuses to hydrate.
        setUploadPending: (userId) => mergedAccountsRepo.setUploadPending(userId),
        // …and the separate "and an attempt was actually refused" flag, which is the
        // one the sidebar footer reads (B4). Two facts, because the first is up during
        // a perfectly healthy upload and must never be shown to the user as a problem.
        markUploadFailed: (userId) => mergedAccountsRepo.markUploadFailed(userId),
        clearUploadPending: (userId) => mergedAccountsRepo.clearUploadPending(userId),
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
      // Same reasoning as the sync pass: `runMerge` reports a failed merge in its
      // RESULT and only throws for the unexpected, so both are instrumented or the
      // ordinary case is invisible (SRS §4.19, `error_occurred`).
      trackError('merge_failed')
    }
  } catch (err) {
    console.error('[SayAgain] sign-in merge threw', err)
    trackError('merge_failed')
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
  // DD-41: the upload flags (pending + failed) are this account's local state, like the
  // card cache and the outbox that runSignOut clears — they must not outlive the
  // account, or the sidebar would keep telling whoever signs in next that THEIR cards
  // did not sync.
  // Best-effort and awaited-but-never-fatal, exactly like the clears inside
  // runSignOut: a storage failure here must not stop the sign-out itself.
  //
  // Done here rather than as a fifth SignOutDep because `lib/sync/sign-out.ts` is
  // outside this item's surface map; recorded as a finding so the seam can be tidied
  // later, in the branch that owns that file.
  return mergedAccountsRepo
    .clearAllUploadState()
    .catch((err) => {
      console.error('[SayAgain] failed to clear the upload flags on sign-out', err)
    })
    .then(() => runSignOut(signOutDeps, opts))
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

// ONE resolution of the toolbar API, read ONCE into ONE const, and everything
// action-shaped in this worker derives from it (DD-33, decision 6): the projection below,
// and the `onClicked` registration inside `defineBackground`. Nothing else asks the
// question again, so the two cannot end up with different answers.
//
// What it buys: the projection below used to be `createActionProjection(browser.action, …)`,
// a bare dereference at MODULE SCOPE. On a runtime without the API that is a `TypeError`
// thrown while the module is still being evaluated — and it does not cost the toolbar
// switch, it costs every listener registered after it: sync, translation, auth, the
// analytics receiver. `DW-86` described exactly that collapse. With the resolver, an absent
// API costs the switch and leaves the rest of the worker standing.
//
// Under this batch's `manifestVersion: 3` pin the null branch is unreachable, because MV3
// Firefox has `browser.action`. It is here anyway, because "unreachable given a build flag
// someone remembers to pass" and "unreachable by construction" are different claims, and
// only the second survives the next script somebody adds.
const actionSurface = resolveActionSurface()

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
//
// The chain itself lives in `lib/toolbar/action-projection.ts`, behind the same
// `ActionSurface` seam `applyActionState` takes, so the ordering it exists for is
// reachable by a unit test. Inside this entrypoint nothing could test it.
//
// On a runtime with no toolbar API the projection is a no-op with the same signature —
// silently, because there is nothing to report: the switch is simply not on the toolbar,
// and every other surface of the flag (each YouTube page's own watch) is unaffected.
const projectActionState: (resolveEnabled: () => boolean | Promise<boolean>) => void =
  actionSurface === null
    ? () => {}
    : createActionProjection(actionSurface, (err) => {
        console.error('[SayAgain] failed to project the toolbar state', err)
        // The on/off flag could not be read, so the toolbar is showing yesterday's answer
        // and the user's click may look like it did nothing (SRS §4.19,
        // `enabled_flag_read_failed`).
        trackError('enabled_flag_read_failed')
      })

// Wiring only for DD-34: the decision — WHICH files, into WHICH tabs, in WHICH order — lives
// in `lib/install/activate-open-tabs.ts`, where a test can reach it. This object is the four
// real browser calls it needs, and nothing else. Same shape and same reason as
// `registerUninstallUrl`, `createAnalyticsFlusher` and `createActionProjection`: nothing inside
// this entrypoint is reachable by a test, and here that matters twice over, because
// `runtime.onInstalled` cannot be dispatched from a test AND Playwright cannot install or
// update an extension (`DW-90`). The unit tests beside that module are the only automated thing
// standing over the ordering.
const activateOpenTabsDeps: ActivateOpenTabsDeps = {
  // THE MANIFEST IS THE ONE LIST — never an array of paths written out here. WXT derives every
  // output filename from its entrypoint's file name, so the manifest it generates already IS
  // the definition site for "which files are our content scripts"; a second list would diverge
  // on the first rename or added entrypoint, and it would diverge SILENTLY (the new entrypoint
  // simply never gets injected). Reading the manifest carries `matches` and `world` along with
  // the files, so the tab query and the MAIN-first ordering come from the same source too.
  //
  // The cast is the MV2/MV3 union in `@types/chrome`: `getManifest()` is typed as either, and
  // only the MV3 arm declares `world`. Nothing is reshaped — the field names are the same three
  // — and the thing a cast cannot see (a WXT output rename) is checked by the built-manifest
  // assertions beside the build-target acceptance tests, not by this line.
  getContentScripts: () =>
    (browser.runtime.getManifest().content_scripts ?? []) as DeclaredContentScript[],
  // Needs no `tabs` permission: `*://*.youtube.com/*` is already a host permission, which is
  // what `query({ url })` reads — the same thing `broadcastSessionChanged` above relies on.
  queryTabs: (urlPatterns) => browser.tabs.query({ url: urlPatterns }),
  injectScript: async ({ tabId, files, world }) => {
    await browser.scripting.executeScript({ target: { tabId }, files, world })
  },
  // A per-tab failure is ordinary — a tab closes, navigates, or is a page Chrome refuses to
  // script — and costs that tab alone. A console line and nothing else: the counts are for a
  // log and a test, never for the user, and there is nothing a user could do with this.
  onError: (err, tabId) =>
    console.error(`[SayAgain] failed to activate the open tab ${tabId ?? '(no id)'}`, err),
  // NOT gated behind a development-only flag, and that is a decision rather than an oversight —
  // the instinct is to keep diagnostics out of a store build, so here is the argument against it.
  //
  // `import.meta.env.DEV` (the flag `App.vue` uses for its own dev-only affordances) is FALSE in
  // exactly the build that matters. Lev tests with `pnpm build`; the Chrome Web Store gets the
  // same artifact. Gating these lines would have hidden every one of them from the only run that
  // was actually broken — which is the position this item was in at the checkpoint: the report
  // was "it does not work in Chrome" and nothing anywhere could say which of eight silent
  // failures had occurred.
  //
  // The cost is bounded by construction: about five lines, ONCE PER ENABLE SESSION — an install,
  // an update, an off→on from the extensions page, or a browser start — plus one per tab that
  // fails. Not per navigation, not per save, and NOT per worker wake, which is the one that would
  // matter: MV3 revives the worker roughly once a minute and none of those revivals prints
  // anything, because `activateOnce` declines before reaching here. These are also the only
  // `console.log` calls in the whole extension (everything else logs at `error` or `warn`), which
  // is deliberate: they are the one path whose success and whose failure look identical from
  // outside, so the log IS the feature rather than a leftover.
  onDetail: (step, data) => console.log(`[SayAgain] activate-open-tabs/${step}`, data),
}

// One activation, however it was triggered: inject, print, and write the durable record. Shared by
// both entry points so an `install` and a `first-worker-start-since-enable` cannot drift into two
// slightly different behaviours — the only thing that differs between them is the `trigger` they
// report.
//
// LINE COMMENTS ONLY IN THIS FILE — not a style preference, a trap. Several comments here quote
// the YouTube match pattern, which ends in a slash-star pair, so to a crude comment-stripper each
// of them looks like the OPENING of a block comment. `background-action-guard.acceptance.test.ts`
// strips comments exactly that way before judging the code, and this file survives only because it
// contains no closing star-slash anywhere to pair with them. Add one JSDoc block and the stripper
// silently swallows the real code between — measured: it took `resolveActionSurface(` out of that
// test's view entirely and reddened three assertions, while the file itself compiled fine. So keep
// every comment in this file to the double-slash form, and quote no closing marker in prose either.
async function runActivation(trigger: ActivationTrigger): Promise<void> {
  console.log(`[SayAgain] activating the open YouTube tabs — trigger=${trigger}`)

  // The trace is collected as well as printed, so the durable record carries the same detail as the
  // console. Per-run rather than on the module-scope deps, because two activations in one worker
  // lifetime must not pour their tabs into one another's record.
  //
  // FAILURES ARE COLLECTED THE SAME WAY, and for a sharper reason than the trace: `onError` used to
  // reach the console ONLY, and the console is the thing this record exists because nobody can
  // read. A manifest read that throws and a tab query that throws both happen before any count is
  // taken, so without this the stored record reads exactly like the ordinary "no YouTube tab was
  // open" — see the field's own note in the repository.
  const seenSteps: Record<string, Record<string, unknown>> = {}
  const failures: string[] = []
  const result = await activateOpenTabs({
    ...activateOpenTabsDeps,
    onDetail: (step, data) => {
      activateOpenTabsDeps.onDetail?.(step, data)
      seenSteps[step] = data
    },
    onError: (err, tabId) => {
      activateOpenTabsDeps.onError(err, tabId)
      // `tabId` is absent for the two failures that are NOT about a tab — the manifest read and
      // the tab query — so those are labelled by what they are rather than as "tab (no id)",
      // which is the confusion this field was added to end.
      const where = tabId === undefined ? 'before any tab' : `tab ${tabId}`
      failures.push(`${where}: ${err instanceof Error ? err.message : String(err)}`)
    },
  })

  // The on/off flag is read HERE, for the LOG ONLY, and the injector still never sees it — the flag
  // keeps its single enforcement boundary in the content script's own gate (DD-31), and nothing
  // about which tabs are activated depends on this read.
  //
  // It closes the last hole in the list this logging exists for: "the injection succeeded and the
  // content script did not mount". With SayAgain switched OFF a completely successful activation is
  // INVISIBLE by design — the injected script mounts nothing and only takes up its storage watch.
  // Without this value that outcome and a genuinely broken injection give the same report and the
  // same `tabsActivated=1`, which is the ambiguity that cost this item a checkpoint.
  const enabled = await enabledRepo.getEnabled().catch((err) => `unreadable (${String(err)})`)
  console.log(
    `[SayAgain] activate-open-tabs/done trigger=${trigger} tabsSeen=${result.tabsSeen} ` +
      `tabsActivated=${result.tabsActivated} tabsFailed=${result.tabsFailed} ` +
      `extensionEnabled=${enabled}` +
      (enabled === false
        ? ' — SayAgain is switched OFF at the toolbar, so an activated tab deliberately shows' +
          ' nothing until the switch is turned back on (DD-31). This is not a failure.'
        : ''),
  )

  // Same facts, kept. `local:activationLog` is readable long after this console is gone — which for
  // a Reload, a disable → enable or a store update is immediately (see the repository's own note).
  await recordActivation({
    at: new Date().toISOString(),
    msSinceWorkerStart: Date.now() - WORKER_STARTED_AT,
    reason:
      trigger === 'first-worker-start-since-enable'
        ? 'no onInstalled event — first worker start since the extension was loaded'
        : trigger,
    trigger,
    outcome: 'activated',
    declaredCount: Number(seenSteps.plan?.declaredCount ?? 0),
    urlPatterns: (seenSteps.plan?.urlPatterns as string[] | undefined) ?? [],
    // `activateOpenTabs` reports each tab as `{ id, status, injecting }`; `id` may be absent there
    // and is normalised to `null` so the stored record has no missing keys to puzzle over.
    tabs: (
      (seenSteps.tabs?.seen as Array<{ id?: number; status: string; injecting: boolean }>) ?? []
    ).map((tab) => ({ id: tab.id ?? null, status: tab.status, injecting: tab.injecting })),
    tabsSeen: result.tabsSeen,
    tabsActivated: result.tabsActivated,
    tabsFailed: result.tabsFailed,
    errors: failures,
    extensionEnabled: enabled,
  })
}

// The ONE gate in front of `runActivation`, deciding whether this worker start is one of the four
// moments a YouTube tab can be holding none of our code. Both triggers below call it; it runs the
// activation at most once per worker. Why it is a seam in `lib/install/` rather than an `if` here:
// the same reason as every other decision in this file — nothing inside this entrypoint is
// reachable by a test, and this one owns a race between two callers a millisecond apart.
const activateOnce = createActivateOnce({
  claimActivation,
  activate: (trigger) => runActivation(trigger),
  onError: (err, trigger) =>
    console.error(`[SayAgain] activation failed (trigger=${trigger})`, err),
})

async function runPass() {
  const { pendingRemaining } = await runRetryPass({
    getPendingCards: async () => {
      const all = await cardsRepo.getAll()
      return all.filter((c) => c.translation_status === 'pending')
    },
    // `apiDeps` already carries the same three fields the translation client takes, so
    // the contract-mismatch signal is wired once rather than at each call site.
    requestTranslation: (req) =>
      requestTranslation(apiDeps, {
        text: req.text,
        targetLang: req.targetLang as SupportedLanguageCode,
      }),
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
              // The card now has its translation locally but the cloud copy will keep
              // the untranslated one until something else re-enqueues it — a silent
              // divergence worth counting (SRS §4.19, `outbox_enqueue_failed`).
              trackError('outbox_enqueue_failed')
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

// THE ONE WAY A TRANSLATION PASS IS STARTED. All four triggers — the retry alarm, the cards
// watch, the manual Retry message and the worker's own start — go through this, so two of them
// arriving together produce one pass and one `POST /translate` per pending card instead of two
// (DW-52: `/translate` is a paid vendor call, and two simultaneous passes miss the server cache
// at the same instant, so the second one is money). A request that arrives while a pass is
// running is not dropped — it buys exactly one more pass afterwards, so a card saved mid-pass is
// still translated promptly rather than waiting out the alarm. The latch itself is in
// `lib/single-flight.ts`, where a test can reach it.
//
// FAILURES ARE REPORTED HERE, IN ONE PLACE, and that is a change worth naming: each trigger used
// to log its own message. A trailing pass belongs to no trigger, so per-caller logging would have
// left the one pass nobody asked for as the one pass nobody hears about — and the seam cannot
// report for us, because the same argument that makes a rejection useless to an alarm listener
// makes it useless to the seam.
const translationPass = createSingleFlight({
  run: () => runPass().catch((err) => console.error('[SayAgain] retry pass failed', err)),
})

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
      | AnalyticsTrackMessage

    if (msg?.type === 'analytics/track') {
      // AC-110 — the ONLY way an event from a content script or `auth.html` reaches
      // `local:analyticsQueue`. The sender scrubbed it, minted its uuid and stamped `at`;
      // this side appends it and, if the message carried a surface, decides the session
      // window on the same serialised chain.
      //
      // Answered immediately and unconditionally: the sender does not wait for a reply and
      // there is none worth waiting for. A failure here costs one analytics event and
      // nothing else (AC-107) — deliberately without a console line, because a save
      // raises several events and a persistent failure would print on every one.
      sendResponse(undefined)
      receiveAnalyticsEvent(msg.event, msg.surface ?? null)
        // AN EVENT WITH NO FOLLOW-UP HAS TO MAKE ITS OWN WAKE.
        //
        // The drain deliberately does not run per event — it rides on the wakes the
        // product was going to make anyway (a save, a rating, a sync pass), and while
        // somebody is watching a video one of those is coming. That reasoning does not
        // survive the welcome page (EXP-02), whose whole point is that the person may do
        // nothing else at all — which is precisely the case we most need to hear about.
        // Measured: install → open the page → pick a language → nothing ever reached
        // PostHog, because no drain had run with a non-empty queue, so the retry alarm
        // was never armed either.
        //
        // So: the page's own events flush at once (the drain is single-flighted, so a
        // burst of them coalesces into one request), and everything else arms the
        // once-a-minute retry — which also closes the same hole for a viewing session in
        // which nobody ever saves anything.
        .then(() => (NEEDS_OWN_FLUSH.has(msg.event?.name) ? flushAnalytics() : ensureAnalyticsAlarm()))
        .catch(() => {})
    } else if (msg?.type === 'translate') {
      requestTranslation(apiDeps, { text: msg.text, targetLang: msg.targetLang }).then(sendResponse)
    } else if (msg?.type === 'translate/retry') {
      // Manual retry (redesign): a card exhausted its automatic retries and is stuck
      // on "Translating…". Reset its backoff entry, then ask for a pass — the card is
      // still `pending`, so the pass picks it up. The content sidebar reflects the
      // change reactively (the card drops out of the "failed" set on reset, then fills
      // in or re-fails via the normal path); it never reads the answer below.
      //
      // THE RESET SURVIVES A PASS THAT IS ALREADY RUNNING, and that is not free — it is
      // paid for in `retry-pending.ts`, which now merges its bookkeeping onto a fresh read
      // instead of writing back the snapshot it started from. Without that, this clear
      // lands in the middle of a pass and is undone by that pass's closing write: the
      // exhausted entry comes back at the cap and the button looks broken. It used to get
      // away with it by starting a SECOND pass that read storage after the clear — the very
      // double pass DW-52 is about.
      //
      // WHAT `ok: true` MEANS NOW. It used to mean "a pass ran for you, just now". It now
      // means "a pass that covers your request has finished" — the trigger's promise waits
      // for the trailing pass when one was already running, so the answer is never earlier
      // than the work. The one thing it never meant and still does not is "translated":
      // the pass may have attempted this card and failed, exactly as before.
      //
      // A PASS THAT FAILED OUTRIGHT ALSO ANSWERS `ok: true`, and that is worth stating
      // because the `ok: false` branch below makes it look otherwise. `trigger()` never
      // rejects and the pass's own error is caught and logged inside the seam's `run`, so
      // nothing about a failed pass can reach this reply; `ok: false` now survives for one
      // case only — `clearRetryEntry` itself failing, i.e. the reset never even landed. The
      // reason to say it out loud is DW-53, the open debt that proposes showing the user a
      // notice when Retry fails: whoever implements it will read this handler, see a false
      // branch already wired, and hang a user-visible "translation failed" notice on a
      // response that cannot tell a failed pass from a successful one — a notice that would
      // simply never appear. That signal has to be built from the pass's own outcome, which
      // means widening what `run` reports, not from this reply.
      //
      // The sidebar does not read it either way — `onCardsRetry` in `content/App.vue` is
      // fire-and-forget and lets the card's own state speak: the retry-state watch flips it
      // out of "Translation failed" the moment the entry is cleared, and then the card list
      // either fills in the translation or the entry comes back at the cap and the Retry
      // button returns. So nothing can be parked on "Translating…" by this reply, whenever
      // it arrives — but anyone who later makes the sidebar WAIT on it should read this.
      clearRetryEntry(msg.id)
        .then(() => translationPass.trigger())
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
      void translationPass.trigger()
    }
    if (alarm.name === SYNC_ALARM) {
      runSync()
    }
    if (alarm.name === ANALYTICS_ALARM) {
      // The retry path for a queue that could not be emptied — a backend outage, or
      // events raised while nothing else was going to wake the worker. It disarms
      // itself as soon as a drain leaves the queue empty.
      void flushAnalytics()
    }
  })

  // Opportunistic immediate retry: when the card list changes and any pending card
  // exists (e.g. a fresh content-script save), run a pass right away rather than
  // only arming the 1-min alarm — so the translation fills in promptly instead of
  // waiting up to a full period. The pass re-arms or clears the alarm based on
  // what is left. When no pending work remains, clear the alarm. Registered
  // synchronously so a revived worker re-binds it (AC 5).
  //
  // THIS WATCH FIRES ON THE PASS'S OWN WRITES — a finished translation patches the card,
  // which is a card-list change — so before DW-52 it was the pass waking its own sibling
  // mid-flight. It now asks `translationPass` like everyone else: during a pass the
  // request is remembered and spent on the single trailing pass rather than starting a
  // second one beside it.
  cardsRepo.watch((cards) => {
    const hasPending = cards.some((c) => c.translation_status === 'pending')
    if (hasPending) {
      void translationPass.trigger()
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
  //
  // Guarded by the SAME `actionSurface` const the projection above derives from — one
  // resolution decides both, so the badge and the click can never disagree about whether
  // there is a toolbar to talk to. Without the guard this dereference throws inside
  // `defineBackground`'s body on a runtime without the API, taking every listener
  // registered after it with it.
  //
  // NAMED LIMIT (DD-33, deferred): the guard is a condition on the resolver's answer
  // rather than a call through the seam, because `ActionSurface` carries the three
  // setters and not `onClicked`, and its shape is fixed by this batch's public interface.
  // So the raw `browser.action.onClicked` survives one line downstream of the thing that
  // authorises it. Safe — nothing between the check and the use can revoke the API — and
  // one line short of tidy. Widening `ActionSurface` is the first thing to do the next
  // time that interface is open.
  if (actionSurface !== null) {
    browser.action.onClicked.addListener(() => {
      enabledRepo
        .toggleEnabled()
        .catch((err) => console.error('[SayAgain] toolbar toggle failed', err))
    })
  }

  // Registered mainly for its REGISTRATION side effect: a profile start fires
  // onStartup and therefore starts this worker, which is what makes the badge correct
  // after a browser restart at all (a restart clears badge text and tooltip). The
  // handler itself is the same idempotent projection every other trigger runs.
  browser.runtime.onStartup.addListener(() => {
    projectActionState(() => enabledRepo.getEnabled())
  })

  // The YouTube tabs the user ALREADY HAD OPEN (AC-111, DD-34). Chrome injects a
  // `content_scripts` entry only into documents that begin loading AFTER an install or an
  // update, so at this instant such a tab holds none of our code — no strip, no deck tab, no
  // capture, and no storage watch, which is why flipping the toolbar switch there did nothing
  // either. This listener is what puts the code in; the switch works in that tab afterwards.
  //
  // ONE OF TWO ENTRY POINTS, not the only one — and the sentence that used to stand here was the
  // reason this shipped half fixed. It said: "the only moment a matching tab can be WITHOUT a
  // content script is the instant after an install or an update, which `onInstalled` names
  // exactly — the event is not a proxy for the condition, it IS the condition." THAT IS FALSE,
  // and Lev disproved it by hand at the checkpoint: switching the extension off and on again from
  // its card in `chrome://extensions` leaves every already-open tab dead too, and fires NO
  // `onInstalled` of any kind (measured 2026-08-07). A browser restart is a fourth such moment.
  // The condition is "the first worker start of this enable session", which the browser's own
  // `session:` storage names; the event is one of the ways that condition arises. The other entry
  // point is the `activateOnce` call further down, and `activate-once.ts` holds the whole
  // argument for keeping both.
  //
  // What survives of the old reasoning, because it is still right: this listener does NOT re-apply
  // at every worker start, which is the OPPOSITE choice from the badge projection and the
  // uninstall URL below. Their argument is sound for THEM — a badge and an uninstall URL are
  // idempotent browser-process state. Injection is code entering a page and is none of those
  // things. MV3 evicts the worker roughly ONCE A MINUTE (measured: five distinct worker instances
  // in four minutes), so at every-start this would re-mount the interface in tabs that already
  // hold a live one (the strip and the deck tab blink away and back, every store re-hydrates, and
  // the fresh mount's auto-caption request flickers YouTube's own CC state), and it would wrap
  // the MAIN-world sniffer's `fetch` patch on top of itself: N injections, N nested wrappers, N
  // duplicate transcript messages per response. The worker-start entry point below is safe from
  // exactly that because it does not act on the start, it acts on the CLAIM. A ping-guard is
  // still refused (DD-34), but only on its surviving ground: its failure mode is a false negative
  // — a page still loading has no listener yet, so it gets injected twice anyway.
  //
  // ONLY `install` AND `update`, filtered POSITIVELY BY NAME. That is also what keeps this line
  // correct on Gecko, whose reason set is `browser_update` / `shared_module_update` rather than
  // Chrome's `chrome_update`. Read the filter narrowly, though: it says this EVENT triggers
  // nothing on a browser upgrade. It does not say the routine cannot run then — if the browser
  // upgrade also reloaded the extension, session storage is empty and the worker-start path below
  // activates, which is correct and is the case the ignored-reason record exists to make legible.
  //
  // Registered synchronously at the top level, like every other listener here, because a
  // revived worker must re-attach it before the event that woke it is delivered. Floating and
  // un-awaited: `activateOpenTabs` never rejects, and nothing may wait on it.
  //
  // IT LOGS, ALWAYS, AND THE LOG IS PART OF THE FEATURE RATHER THAN A DEBUGGING LEFTOVER. DD-34
  // said the counts "are for a log and a test" while no log existed, and the result was that all
  // eight ways this can do nothing — worker never started, event never arrived, reason filtered
  // out, no declared scripts, empty pattern union, zero tabs returned, every tab skipped by the
  // status filter, injection fine but the content script did not mount — looked exactly alike
  // from outside, i.e. exactly like success. That is not a diagnosis problem, it is a design
  // hole: this is a one-shot, invisible, un-retried path whose failure the user experiences as
  // "the extension does nothing" and which nothing else in the product can report on.
  //
  // Two lines are unconditional. The REASON line proves the event arrived and says what it
  // carried, which is the only way to tell "no event" from "an event we chose to ignore" — and
  // the ignored case is real and expected: a disable→enable from `chrome://extensions` fires
  // nothing at all, while `chrome_update` / `browser_update` arrive and are deliberately dropped.
  // The OUTCOME line carries the three counts even when all of them are zero, because zero is the
  // answer that needs explaining and the one a reader will otherwise assume never happened.
  // EXP-02: the welcome tab. `tabs.create` on an extension page of our own needs no
  // `tabs` permission, exactly like the auth page above it. Failure is logged and
  // dropped — nothing downstream depends on the tab existing, and the language question
  // it asks is still asked (less well) by the in-player window on the first capture.
  async function openWelcomeTab(): Promise<void> {
    try {
      await browser.tabs.create({ url: browser.runtime.getURL('/welcome.html') })
    } catch (err) {
      console.error('[SayAgain] could not open the welcome tab', err)
    }
  }

  browser.runtime.onInstalled.addListener((details) => {
    if (details.reason !== 'install' && details.reason !== 'update') {
      console.log(
        `[SayAgain] onInstalled reason=${details.reason} — not an install or an update, so this ` +
          `event triggers nothing (DD-34)`,
      )
      // The IGNORED case is written down too, and it is not bookkeeping for its own sake: it is the
      // only thing separating "the event never arrived" from "it arrived carrying a reason we
      // deliberately drop". Those produce an identical absence of everything else and have
      // completely different answers — one is a broken listener, the other is correct behaviour.
      //
      // Note what it no longer implies: an ignored reason does NOT mean the open tabs go
      // unactivated. The worker-start trigger below covers the moments no event names, so a browser
      // update — which arrives here as `browser_update` and is dropped — is followed by the ordinary
      // first-worker-start activation if the extension was in fact reloaded.
      void recordActivation({
        at: new Date().toISOString(),
        msSinceWorkerStart: Date.now() - WORKER_STARTED_AT,
        reason: String(details.reason),
        trigger: 'ignored-reason',
        outcome: 'ignored',
        declaredCount: 0,
        urlPatterns: [],
        tabs: [],
        tabsSeen: 0,
        tabsActivated: 0,
        tabsFailed: 0,
        // Nothing ran, so nothing could fail. Present and empty rather than absent, for the same
        // reason every other field is: a reader squinting at JSON must never have to wonder
        // whether a missing key means "none" or means "we did not get that far".
        errors: [],
        extensionEnabled: 'not read — nothing was injected',
      })
      return
    }
    console.log(`[SayAgain] onInstalled reason=${details.reason}`)
    void activateOnce(details.reason)
    // EXP-02: a fresh INSTALL — and only an install, never an update — opens the welcome
    // tab. An extension leaves nothing on screen after it is added, so without this the
    // viewer's next move is to go back to whatever they were doing and forget; and the
    // one question the extension cannot work without (which language to translate into)
    // is otherwise asked by a modal that interrupts their first capture.
    //
    // Un-awaited and swallowed: a tab that will not open is not a reason to abandon the
    // activation that runs beside it.
    if (details.reason === 'install') {
      // The counterpart to the goodbye page's `extension_uninstalled`. Raised from the
      // worker, not from the welcome tab: the tab can be closed before it paints, and a
      // person who never sees it still installed. `installed` minus `welcome_opened` is
      // exactly the group that installed and never even looked.
      track('extension_installed')
      // Same reason as the message handler below: an install may be followed by nothing
      // at all, and the event that says "somebody installed this" is worthless late.
      void flushAnalytics()
      void openWelcomeTab()
    }
  })

  // THE OTHER TRIGGER, and the one that finishes what the install-and-update path started
  // (AC-111). Two of the four moments a
  // YouTube tab can be left holding none of our code report no `onInstalled` at all: a
  // disable → enable from `chrome://extensions`, and a browser restart. Both are measured facts, not
  // guesses — after the card's enable toggle a new worker starts and no `onInstalled` arrives.
  //
  // `activateOnce` is what makes this safe to call at EVERY worker start: it acts only when the
  // once-per-enable-session claim in `session:` storage is still unclaimed, which is true exactly
  // once per install, update, enable or browser start, and false on the ordinary eviction-and-revival
  // that MV3 performs about once a minute. That is the distinction DD-34 needed and could not get
  // from an event.
  //
  // A CALL AND NOTHING ELSE — no timer here, and no reading of the grace constant. `activateOnce`
  // waits for THIS trigger and not for the lifecycle ones, so which trigger gets to name the reason
  // is decided inside the seam a test can reach rather than by the order two timers come out of a
  // queue. An earlier draft did the waiting here, which left it unreachable by any assertion:
  // dropping it would have kept every visible behaviour intact while the activation record filed
  // every install as a plain worker start, for ever, with nothing to notice.
  //
  // Un-awaited: nothing may wait on it, and it never rejects.
  void activateOnce('first-worker-start-since-enable')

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
  // period after a revival (e.g. right after the backend recovers). The pass
  // re-arms or clears the alarm based on what is left to retry.
  cardsRepo
    .getAll()
    .then((cards) => {
      if (cards.some((c) => c.translation_status === 'pending')) {
        return translationPass.trigger()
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

  // The uninstall page (AC-108), applied at EVERY worker start rather than from an
  // `onInstalled` listener — DD-31's argument, unchanged here: re-applying
  // browser-process state at every start is correct whether or not it survived, and
  // costs one storage read, while depending on knowing when it survives is a guess that
  // fails silently. An install, an update, a browser restart and an eviction-plus-
  // revival all ARE worker starts, so nothing else needs a hook.
  //
  // It is set unconditionally, even though the extension cannot know whether the
  // backend has an analytics key: the page is a courtesy that thanks the person, and
  // the alternative to setting it always is no page at all. When analytics is
  // unconfigured the answer is accepted and discarded.
  //
  // This is also the first caller of `getInstallId` on a fresh profile, which is why
  // lazy minting needs no `onInstalled` listener to back it up.
  //
  // The URL itself — the id in the FRAGMENT, escaped, and nothing beside it — is built in
  // `lib/analytics/uninstall-url.ts`, behind the same injected seam the drain and the
  // toolbar projection use, and for the same reason: nothing in this entrypoint is
  // reachable by a test. That matters more here than for either of those, because Chrome
  // exposes no getter for the uninstall URL and Playwright cannot uninstall an extension
  // (`DW-90`), so the unit test beside that module is the ONLY thing standing over a line
  // whose regression would make the published privacy policy untrue.
  void registerUninstallUrl({
    getInstallId,
    setUninstallURL: (url) => browser.runtime.setUninstallURL(url),
    baseUrl: BACKEND_URL,
    onError: (err) => console.error('[SayAgain] failed to set the uninstall URL', err),
  })

  // Drain whatever survived the last eviction (AC-106). Floating, un-awaited and last
  // among the async start-up work, so it cannot delay the synchronous listener
  // registrations above — the MV3 rule this file obeys throughout.
  void flushAnalytics()

  // Every worker start re-applies the toolbar indicator (DD-31): an install, an
  // update, a disable/enable, a browser restart and an eviction-plus-revival all ARE
  // worker starts, so nothing else needs its own hook. Floating and un-awaited, and
  // last in the body, so it cannot delay the synchronous listener registrations above
  // — the MV3 rule this file obeys throughout.
  projectActionState(() => enabledRepo.getEnabled())
})
