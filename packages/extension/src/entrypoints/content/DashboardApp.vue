<template>
  <!-- Story 9.2 (DD-19, SRS §4.14): the DASHBOARD surface — the thin sibling of the
       watch-page App, mounted on no-video www.youtube.com pages (home feed, search,
       channels; routing in index.ts). Deliberately minimal: the right-edge tab, the
       same presentational CardsPanel (minus the "this video" filter), the settings
       window, account actions, and the flash notice. NO player adapter loops, NO
       transcript/capture/strip/banner wiring — there is no player here. -->
  <div :class="$style.overlay" @keydown="isolateKeys" @keyup="isolateKeys">
    <!-- Account-action failures must not be silent here either (same transient
         one-liner as the watch page; uiStore.flash self-clears after 3s). -->
    <p v-if="uiStore.flashNotice" :class="$style.notice">{{ uiStore.flashNotice }}</p>

    <!-- The entry tab: always rendered, even at 0 cards (AC-81); the opened deck
         slides OVER it (deck z 50 > tab z 8, mockup stacking). The tab stays this
         surface's OWN entry point — it is only the open state behind it that is
         shared with the watch page's control-bar button (DD-30). -->
    <DashboardTab :count="phrasesStore.count" @open="uiStore.setDeckOpen(true)" />

    <!-- Same slide-in pattern as the watch page (App.vue .cardsSlide); the panel is a
         page-level surface, so it follows YouTube's live theme (AC-79, DD-18). -->
    <Transition
      :enter-active-class="$style.slideActive"
      :leave-active-class="$style.slideActive"
      :enter-from-class="$style.slideHidden"
      :leave-to-class="$style.slideHidden"
    >
      <div v-if="uiStore.deckOpen" :class="$style.cardsSlide" :data-sa-theme="youTubeTheme">
        <CardsPanel
          :account="cardsAccount"
          :cards="cardsPanelCards"
          :filtered="false"
          :filter-available="false"
          :footer-status="cardsFooterStatus"
          empty-reason="onboarding"
          :saved-count="phrasesStore.count"
          :limit-count="FREE_CARD_LIMIT"
          :email="cardsEmail"
          :avatar-label="cardsAvatarLabel"
          :pro="authStore.isPro"
          @play="onCardsPlay"
          @delete="onCardsDelete"
          @retry="onCardsRetry"
          @open-settings="settingsWindowOpen = true"
          :due-count="reviewDueCount"
          :review-available="reviewAvailable"
          @open-review="onReviewOpen"
          @close="uiStore.setDeckOpen(false)"
          @sign-in="accountActions.openAuth"
          @go-pro="accountActions.upgrade"
          @manage-subscription="accountActions.manageSubscription"
          @sign-out="accountActions.signOut"
        />

        <!-- The review sheet renders INSIDE the panel's bounds (AC-91) — absolutely
             positioned over the same fixed container, never a full-page surface. -->
        <ReviewSheet
          v-if="reviewStore.open"
          :phase="reviewSheetPhase"
          :due-count="reviewStore.dueCount"
          :next-due-at="reviewStore.nextDue"
          :session-size="reviewStore.sessionSize"
          :max-size="reviewStore.maxSize"
          :position="reviewStore.position"
          :total="reviewStore.sessionTotal"
          :revealed="reviewStore.revealed"
          :card="reviewSheetCard"
          :previews="reviewStore.previews"
          :tally="reviewStore.tally"
          :reviewed-count="reviewStore.reviewedCount"
          :media-available="reviewMediaAvailable"
          @set-size="reviewStore.setSize"
          @start="onReviewStart"
          @reveal="reviewStore.reveal"
          @rate="onReviewRate"
          @abort="reviewStore.abort"
          @close="reviewStore.close"
        >
          <template #media>
            <!-- Deliberately NOT keyed by card id: the same relay frame is reused and
                 simply told to load the next video (AC 12.4.5). Remounting it per card
                 would tear down and re-create the player — the very cost the relay
                 exists to avoid. -->
            <ReviewPlayer
              :video-id="reviewSheetCard?.video_id ?? ''"
              :start-seconds="reviewSheetCard?.timestamp_seconds ?? 0"
              :end-seconds="reviewSheetCard?.phrase_end_seconds ?? null"
              @unavailable="onReviewPlayerUnavailable"
            />
          </template>
        </ReviewSheet>
      </div>
    </Transition>

    <!-- Settings from the deck gear (AC-83): a plain fixed wrapper — no player, no
         Teleport, no caption-layer host. SettingsWindow's .modal fills it (it is
         designed to fill a positioned container). Page-level surface → live theme
         (unlike the watch page, where it sits over the dark player and stays dark). -->
    <div v-if="settingsWindowOpen" :class="$style.settingsHost" :data-sa-theme="youTubeTheme">
      <SettingsWindow
        :open="settingsWindowOpen"
        :native-language-code="settingsStore.nativeLanguage"
        :hover-to-pause="settingsStore.hoverToPause"
        :online="settingsStore.editable"
        :languages="languageOptions"
        @select-language="onSettingsSelectLanguage"
        @toggle-hover="settingsStore.setHoverToPause"
        @close="settingsWindowOpen = false"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { SUPPORTED_LANGUAGES } from '@say-again/shared'
import { isEditableTarget } from '../../lib/keyboard/is-editable-target'
import ReviewPlayer from '../../components/redesign/ReviewPlayer.vue'
import ReviewSheet from '../../components/redesign/ReviewSheet.vue'
import { useReviewSession } from '../../lib/review/use-review-session'
import CardsPanel, {
  type CardsPanelCard,
  type FooterStatus,
  type AccountState,
} from '../../components/redesign/CardsPanel.vue'
import DashboardTab from '../../components/redesign/DashboardTab.vue'
import SettingsWindow, { type LanguageOption } from '../../components/redesign/SettingsWindow.vue'
import '../../lib/theme/theme-tokens.css'
import { useYouTubeTheme } from '../../lib/theme/use-youtube-theme'
import { YouTubePlayerAdapter } from '../../lib/adapters/youtube-player-adapter'
import { usePhrasesStore, FREE_CARD_LIMIT } from '../../stores/phrases'
import * as cardsRepo from '../../lib/storage/cards-repository'
import { setPendingCardReplay } from '../../lib/storage/pending-card-replay-repository'
import {
  getRetryState,
  watchRetryState,
  type TranslationRetryState,
} from '../../lib/storage/translation-retry-repository'
import { MAX_ATTEMPTS } from '../../lib/translation/retry-pending'
// DD-41 / DW-147 — same id-free read as the watch page: "your cards did not reach the
// cloud". The worker owns the per-account flag; this surface only sees a boolean. The
// FAILED flag, not the pending one — see the watch page for why they are two facts.
import {
  isAnyUploadFailed,
  watchAnyUploadFailed,
} from '../../lib/storage/merged-accounts-repository'
import type { TranslateRetryMessage } from '../../lib/messaging/translate-message'
import { useUiStore } from '../../stores/ui'
import { useSettingsStore } from '../../stores/settings'
import { useAuthStore } from '../../stores/auth'
import { useAccountActions } from '../../lib/cards/use-account-actions'
// The footer's priority order, shared with the watch page (Story 5.3 + DD-41/B4).
import { deriveFooterStatus } from '../../lib/cards/footer-status'
import type { AuthMessage } from '../../lib/messaging/auth-message'
// Analytics (DD-32). The SURFACE this container is — `dashboard` — is declared once by
// the entrypoint that mounts it (`content/index.ts`, at the mount commit), before this
// app's first tick, so there is one declaration site for both containers rather than two
// that could disagree. Nothing here declares it again.
import { track, trackError } from '../../lib/analytics/track'

// The adapter is used only for navigateTo and getCurrentVideoId here (cross-video
// full reload with the `t` param — DD §7 Replay); on a page with no `v` in the URL
// it always takes the full-navigation branch. No player root is required, and no
// player loops run on these pages. See onCardsPlay for the one page that mounts
// this surface WITH a `v`.
const adapter = new YouTubePlayerAdapter()
const { theme: youTubeTheme } = useYouTubeTheme()
const phrasesStore = usePhrasesStore()
const uiStore = useUiStore()
const settingsStore = useSettingsStore()
const authStore = useAuthStore()
// The shared account-actions seam (Sign in / Go Pro / Manage / Sign out + the
// activation poll and foreground re-pull) — same flows, same failure copy as the
// watch page (Story 9.2 AC).
const accountActions = useAccountActions({ authStore, uiStore })

const settingsWindowOpen = ref(false)
const languageOptions = computed<LanguageOption[]>(() =>
  SUPPORTED_LANGUAGES.map((l) => ({ code: l.code, native: l.native, english: l.label })),
)

// 'loading' while the first session/profile pull resolves or a post-upgrade
// activation confirms — same rule as the watch page (no Sign-in → profile flash).
const cardsAccount = computed<AccountState>(() => {
  if (!authStore.ready || accountActions.activating.value) return 'loading'
  return authStore.signedIn ? 'signedIn' : 'guest'
})

// DD-41: the sign-in bulk upload of this device's cards was refused. Primed on mount,
// kept current by the storage watch — the same live copy the watch page keeps, because
// the dashboard is reached from the same sidebar.
const cardsUploadFailed = ref(false)

// Same shared order as the watch page, with the signals this surface does not have left
// out: off-watch there is no transcript ("no subtitles here" is meaningless) and no
// translate-derived connectivity signal, so what remains is upload-failed → limit →
// auto. Passing them as absent rather than re-writing the order is the point of the
// shared function — a condition added there arrives here too (DD-41 / B4: a failed
// sign-in upload wears the existing "Server problem" state, since the cards are on the
// device and not in the cloud).
const cardsFooterStatus = computed<FooterStatus>(() =>
  deriveFooterStatus({
    uploadFailed: cardsUploadFailed.value,
    atLimit: phrasesStore.atLimit,
  }),
)

const cardsEmail = computed(() => authStore.email ?? '')
const cardsAvatarLabel = computed(() => (authStore.email ? authStore.email[0]!.toUpperCase() : 'U'))

// Exhausted-retry cards → "Translation failed" + Retry (same derivation as the
// watch page; the worker owns local:translation-retry).
const stalledIds = ref<Set<string>>(new Set())
function applyRetryState(state: TranslationRetryState) {
  const next = new Set<string>()
  for (const [id, entry] of Object.entries(state)) {
    if (entry.attempts >= MAX_ATTEMPTS) next.add(id)
  }
  stalledIds.value = next
}

// All cards, newest first (no per-video filter exists here).
const cardsPanelCards = computed<CardsPanelCard[]>(() =>
  phrasesStore.byNewest.map((c) => ({
    id: c.id,
    phrase_text: c.phrase_text,
    translation: c.translation,
    translation_lang: c.translation_lang,
    translation_status: c.translation_status,
    video_title: c.video_title,
    failed: c.translation_status === 'pending' && stalledIds.value.has(c.id),
  })),
)

// Play from the dashboard is normally a cross-video navigation: full reload to the
// card's watch URL at its timestamp (AC-83; T-10 full-reload behavior). It takes
// exactly the watch page's cross-video branch (App.vue onCardsPlay): the one-shot
// handoff is written and AWAITED first, so the record lands before the full-reload
// navigation tears this page down (DD-17, Story 8.2 AC-77). The destination watch
// page consumes it on mount and reopens the card + replays the phrase once. Without
// this write the deck merely seeks: the video opens at `?t=` and plays straight on.
// A failed write still navigates — the same degradation the watch page has: the
// moment opens, just without the card.
//
// The same-video guard below is the watch page's own check, carried over in its
// defensive form. It is DEFENSIVE, not reachable on today's routing: this surface
// mounts on the home feed, search and channel pages, none of which carry a `v` in
// the URL, so the branch does not fire and nothing about those pages changes. The
// one page that used to carry a `v` while still mounting this surface — the
// popped-out live-chat window (`/live_chat`) — no longer mounts anything at all,
// since the surface router in index.ts was corrected in this same batch.
//
// It is kept precisely because its worth does not depend on that router staying
// right. If this surface ever mounts on a page with a `v` again, `navigateTo` sees
// the ids match and calls seekTo, which finds no <video> and silently does nothing —
// so no navigation happens and nothing would ever consume a handoff record we had
// written. It would instead sit in chrome.storage.local, which every tab shares, and
// fire on the NEXT load of that video within its two-minute life: the user's stream
// tab would pop a card and jump to a fragment because of something done in a
// different window. Write nothing when we cannot navigate away.
async function onCardsPlay(id: string) {
  const card = phrasesStore.cards.find((c) => c.id === id)
  if (!card) return
  // Asked of the adapter, never parsed here: how a YouTube URL names its video is
  // the adapter's knowledge, and a second copy of it in this component is exactly
  // how the two surfaces drift apart again (App.vue asks the adapter too).
  const currentVideoId = adapter.getCurrentVideoId()
  if (currentVideoId && currentVideoId === card.video_id) {
    // SRS §4.19 (`phrase_replayed`) — the same-video branch, which is defensive rather than reachable on
    // today's routing (see the note above). Counted anyway, because if this surface ever
    // mounts on a page with a `v` again the replay is real and an uncounted one would be
    // a hole nobody would think to look for.
    track('phrase_replayed', { surface: 'deck_same_video' })
    adapter.navigateTo(card.video_url, card.timestamp_seconds)
    return
  }
  try {
    await setPendingCardReplay({ cardId: card.id, videoId: card.video_id, setAt: Date.now() })
  } catch (err) {
    console.error('[SayAgain] failed to write the pending card replay', err)
  }
  // No `phrase_replayed` here. A jump from the dashboard is a full reload, and the watch
  // page raises `deck_cross_video` when the replica actually opens and plays there
  // (App.vue, `armPendingReplay`) — one call site for the whole cross-video path, on the
  // side of the navigation that is not being torn down (SRS §4.19, DD-32).
  adapter.navigateTo(card.video_url, card.timestamp_seconds)
}

function onCardsDelete(id: string) {
  phrasesStore.remove(id).catch(() => {
    uiStore.flash("Couldn't delete — try again.")
    // SRS §4.19 (`error_occurred`) — the same failure as the watch page's deck, on the surface where most
    // tidying-up actually happens.
    trackError('delete_failed')
  })
}

function onCardsRetry(id: string) {
  const msg: TranslateRetryMessage = { type: 'translate/retry', id }
  browser.runtime.sendMessage(msg).catch((err) => console.error('[SayAgain] retry translation failed', err))
}

function onSettingsSelectLanguage(code: string) {
  settingsStore.setNativeLanguage(code)
}

function isolateKeys(e: KeyboardEvent) {
  if (isEditableTarget(e.target)) e.stopPropagation()
}

// Esc closes the settings window (document-level: after clicking the gear, focus
// is still on the gear — the window's own handler only fires with focus inside).
function onEscape(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  if (settingsWindowOpen.value) settingsWindowOpen.value = false
}

// Re-hydrate settings whenever the settings window opens (Story 3.7 AC4 recovery):
// a registered user who went read-only offline gets a fresh GET /profile on reopen.
watch(settingsWindowOpen, (open, prev) => {
  if (open && !prev)
    settingsStore.hydrate().catch((err) => console.error('[SayAgain] settings re-hydrate on open failed', err))
})

// AC-67 back-fill (same as the watch page): choosing a language from the dashboard's
// settings window adopts it onto "Set language to translate" cards; the background
// retry then fills the text.
watch(
  [() => settingsStore.nativeLanguage, () => phrasesStore.count],
  ([lang]) => {
    if (lang)
      phrasesStore
        .adoptLanguageForNolangCards(lang)
        .catch((err) => console.error('[SayAgain] language back-fill failed', err))
  },
  { immediate: true },
)

let unwatchCards: (() => void) | null = null
let unwatchRetry: (() => void) | null = null
let unwatchUploadFailed: (() => void) | null = null
let authMessageListener: Parameters<typeof browser.runtime.onMessage.addListener>[0] | null = null

onMounted(() => {
  phrasesStore.hydrate().catch((err) => console.error('[SayAgain] failed to hydrate phrases', err))
  unwatchCards = cardsRepo.watch((cards) => phrasesStore.setCards(cards))
  getRetryState()
    .then(applyRetryState)
    .catch((err) => console.error('[SayAgain] failed to read translation retry state', err))
  unwatchRetry = watchRetryState(applyRetryState)
  // DD-41 / B4 — the footer's "your cards did not reach the cloud" signal. Torn down below.
  isAnyUploadFailed()
    .then((failed) => { cardsUploadFailed.value = failed })
    .catch((err) => console.error('[SayAgain] failed to read the upload-failed flag', err))
  unwatchUploadFailed = watchAnyUploadFailed((failed) => { cardsUploadFailed.value = failed })
  uiStore.hydrate().catch((err) => console.error('[SayAgain] failed to hydrate UI state', err))
  settingsStore.hydrate().catch((err) => console.error('[SayAgain] failed to hydrate settings', err))
  authStore.refresh().catch((err) => console.error('[SayAgain] failed to pull auth session', err))

  // Session-changed push (DD-09's one push): re-pull auth, re-issue a one-shot
  // pending upgrade (a signed-out Go Pro click that routed through sign-in), and
  // re-hydrate settings — same contract as the watch page, minus the
  // translate-connectivity flags (none exist here).
  authMessageListener = (message: unknown, _sender, sendResponse) => {
    const msg = message as AuthMessage
    if (msg?.type === 'auth/session-changed') {
      authStore
        .refresh()
        .then(() => accountActions.consumePendingUpgradeAfterSessionChange())
        .catch((err) => console.error('[SayAgain] auth re-pull failed', err))
      settingsStore.hydrate().catch((err) => console.error('[SayAgain] settings re-hydrate failed', err))
      if (msg.reason === 'expired') authStore.showSignInPrompt()
    }
    // Respond immediately so the worker's awaited broadcast settles (see App.vue).
    sendResponse(undefined)
    return true
  }
  browser.runtime.onMessage.addListener(authMessageListener)
  document.addEventListener('keydown', onEscape)
})

onUnmounted(() => {
  document.removeEventListener('keydown', onEscape)
  if (authMessageListener) {
    browser.runtime.onMessage.removeListener(authMessageListener)
    authMessageListener = null
  }
  unwatchCards?.()
  unwatchCards = null
  unwatchRetry?.()
  unwatchRetry = null
  unwatchUploadFailed?.()
  unwatchUploadFailed = null
})

// ---- Epic 12 (Stories 12.2 / 12.4): the review session ----------------------------
// The SAME shared seam the watch App uses — the due-count badge and its clock, the card
// mapped into the sheet's shape, open / start / rate, and the player's per-card
// availability verdict. Reviewing must behave identically wherever the panel was opened
// from, so there is exactly one implementation of this wiring.
// No `onOpen` here: the watch page pauses its video when a session starts (AC-95), and
// on a home/search/channel page there is no video to pause.
const {
  store: reviewStore,
  dueCount: reviewDueCount,
  reviewAvailable,
  sheetPhase: reviewSheetPhase,
  sheetCard: reviewSheetCard,
  mediaAvailable: reviewMediaAvailable,
  open: onReviewOpen,
  start: onReviewStart,
  rate: onReviewRate,
  onPlayerUnavailable: onReviewPlayerUnavailable,
} = useReviewSession({ phrasesStore })

</script>

<style module>
.overlay {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 0;
}

/* Same transient top-center one-liner as the watch page's .degraded banner. */
.notice {
  position: absolute;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  background: rgba(0, 0, 0, 0.7);
  color: #fff;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  font-size: 13px;
  padding: 6px 14px;
  border-radius: 4px;
  pointer-events: none;
}

/* The slide-in deck — same pattern as App.vue's .cardsSlide (full height, right
   edge, no permanent layout space). */
.cardsSlide {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  z-index: 50;
  display: flex;
  flex-direction: column;
  pointer-events: auto;
}

.cardsSlide > * {
  flex: 1;
  min-height: 0;
  box-sizing: border-box;
  border-radius: 0;
}

.slideActive {
  transition: transform 0.26s ease;
}

.slideHidden {
  transform: translateX(100%);
}

/* Full-viewport host for the settings window (its .modal is position:absolute
   inset:0 and re-enables pointer-events on itself). Above the deck. */
.settingsHost {
  position: fixed;
  inset: 0;
  z-index: 60;
  pointer-events: none;
}
</style>
