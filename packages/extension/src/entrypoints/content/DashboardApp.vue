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
         slides OVER it (deck z 50 > tab z 8, mockup stacking). -->
    <DashboardTab :count="phrasesStore.count" @open="uiStore.setDashboardOpen(true)" />

    <!-- Same slide-in pattern as the watch page (App.vue .cardsSlide); the panel is a
         page-level surface, so it follows YouTube's live theme (AC-79, DD-18). -->
    <Transition
      :enter-active-class="$style.slideActive"
      :leave-active-class="$style.slideActive"
      :enter-from-class="$style.slideHidden"
      :leave-to-class="$style.slideHidden"
    >
      <div v-if="uiStore.dashboardOpen" :class="$style.cardsSlide" :data-sa-theme="youTubeTheme">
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
          @open-review="onReviewOpen"
          @close="uiStore.setDashboardOpen(false)"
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
import { SUPPORTED_LANGUAGES, type Rating } from '@say-again/shared'
import { isEditableTarget } from '../../lib/keyboard/is-editable-target'
import ReviewPlayer from '../../components/redesign/ReviewPlayer.vue'
import ReviewSheet, {
  type ReviewSheetCard,
  type ReviewSheetPhase,
} from '../../components/redesign/ReviewSheet.vue'
import { useReviewStore } from '../../stores/review'
import { dueCards } from '../../lib/review/review-queue'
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
import {
  getRetryState,
  watchRetryState,
  type TranslationRetryState,
} from '../../lib/storage/translation-retry-repository'
import { MAX_ATTEMPTS } from '../../lib/translation/retry-pending'
import type { TranslateRetryMessage } from '../../lib/messaging/translate-message'
import { useUiStore } from '../../stores/ui'
import { useSettingsStore } from '../../stores/settings'
import { useAuthStore } from '../../stores/auth'
import { useAccountActions } from '../../lib/cards/use-account-actions'
import type { AuthMessage } from '../../lib/messaging/auth-message'

// The adapter is used ONLY for navigateTo here (cross-video full reload with the
// `t` param — DD §7 Replay); with no `v` in the current URL it always takes the
// full-navigation branch. No player root is required on these pages.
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

// Off-watch there is no transcript ("no subtitles here" is meaningless) and no
// translate-derived connectivity signal, so the footer is just limit → auto.
const cardsFooterStatus = computed<FooterStatus>(() =>
  phrasesStore.atLimit ? 'limit' : 'auto',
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

// Play from the dashboard is ALWAYS a cross-video navigation: full reload to the
// card's watch URL at its timestamp (AC-83; T-10 full-reload behavior).
function onCardsPlay(id: string) {
  const card = phrasesStore.cards.find((c) => c.id === id)
  if (!card) return
  adapter.navigateTo(card.video_url, card.timestamp_seconds)
}

function onCardsDelete(id: string) {
  phrasesStore.remove(id).catch(() => uiStore.flash("Couldn't delete — try again."))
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
let authMessageListener: Parameters<typeof browser.runtime.onMessage.addListener>[0] | null = null

onMounted(() => {
  phrasesStore.hydrate().catch((err) => console.error('[SayAgain] failed to hydrate phrases', err))
  unwatchCards = cardsRepo.watch((cards) => phrasesStore.setCards(cards))
  getRetryState()
    .then(applyRetryState)
    .catch((err) => console.error('[SayAgain] failed to read translation retry state', err))
  unwatchRetry = watchRetryState(applyRetryState)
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
})

// "Now" for the due calculation. Re-stamped when the sheet is opened (so the badge,
// the due list and the start screen cannot disagree) AND on a slow tick, because a
// frozen "now" would leave a card saved after mount — or one whose interval elapsed
// while the panel sat open — permanently absent from the badge.
const REVIEW_TICK_MS = 30_000
const reviewNow = ref(new Date())
let reviewTickTimer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  reviewTickTimer = setInterval(() => {
    reviewNow.value = new Date()
  }, REVIEW_TICK_MS)
})
onUnmounted(() => {
  if (reviewTickTimer) clearInterval(reviewTickTimer)
})

// ---- Epic 12 (Story 12.2): the review session ------------------------------------
// The store owns the session; this app owns the card list it runs over and the panel
// it renders inside. Opening reads the CURRENT cards so the due count is never stale.
const reviewStore = useReviewStore()

const reviewSheetPhase = computed<ReviewSheetPhase>(() =>
  reviewStore.phase === 'closed' ? 'start' : (reviewStore.phase as ReviewSheetPhase),
)

const reviewSheetCard = computed<ReviewSheetCard | null>(() => {
  const card = reviewStore.currentCard
  if (!card) return null
  return {
    id: card.id,
    phrase_text: card.phrase_text,
    translation: card.translation,
    video_id: card.video_id,
    video_title: card.video_title,
    timestamp_seconds: card.timestamp_seconds,
    phrase_end_seconds: card.phrase_end_seconds ?? null,
  }
})

// The badge counts what is due across the WHOLE collection, not the filtered view —
// "this video only" is a browsing filter, not a scope for the learning loop.
const reviewDueCount = computed(() => {
  // Touch the tick so the count also refreshes on its own as intervals elapse; the
  // actual comparison uses a fresh Date so a card saved a moment ago counts at once.
  void reviewNow.value
  return dueCards(phrasesStore.cards, new Date()).length
})

function onReviewOpen() {
  reviewNow.value = new Date()
  reviewStore.openReview(phrasesStore.cards, reviewNow.value)
}

function onReviewStart() {
  reviewStore.start(phrasesStore.cards, new Date())
}

async function onReviewRate(rating: Rating) {
  await reviewStore.rate(rating, new Date())
}


// ---- Epic 12 (Story 12.4): the review card's own player ---------------------------
// The player is OFFERED, never assumed (DD-27): the moment the relay or the embed says
// it cannot play, the card drops to text only and the session carries on.
const reviewPlayerFailed = ref(false)

function onReviewPlayerUnavailable(reason: string) {
  reviewPlayerFailed.value = true
  console.info('[SayAgain] review player unavailable:', reason)
}

// Each card gets a fresh verdict — one dead video must not condemn the next card.
watch(
  () => reviewStore.currentCard?.id,
  () => {
    reviewPlayerFailed.value = false
  },
)

const reviewMediaAvailable = computed(
  () => !reviewPlayerFailed.value && !!reviewSheetCard.value?.video_id,
)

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
