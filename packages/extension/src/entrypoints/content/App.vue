<template>
  <!-- Wrapper is pointer-events: none so clicks pass through to YouTube -->
  <div :class="$style.overlay" @keydown="isolateKeys" @keyup="isolateKeys">
    <!-- Phrase-card feedback stays inline (not in the sidebar): it must work
         when the sidebar is collapsed, since the card is used independently of
         the panel. The sidebar (Story 1.5) carries its own messages for its own
         actions (DD §4.9). -->
    <p v-if="degraded" :class="$style.degraded">Subtitles not detected.</p>
    <p v-else-if="replayError" :class="$style.degraded">Couldn't replay — player not found.</p>
    <p v-else-if="saveError" :class="$style.degraded">Couldn't save — try again.</p>
    <!-- Ephemeral store-driven notice (Story 4.3 review): raised by nested panel
         actions (e.g. a failed "Manage subscription" click) via uiStore.flash().
         Same transient banner as the save/limit feedback; self-clears after 3s. -->
    <p v-else-if="uiStore.flashNotice" :class="$style.degraded">{{ uiStore.flashNotice }}</p>
    <!-- Story 5.4: the redesign blue capture popup replaces the MVP PhraseCard. It is
         Teleported INTO a caption-layer host inside #movie_player (useCaptionLayerHost)
         so it centres over the video above the subtitle, follows fullscreen/scroll, and
         sits ABOVE the native chrome (it's an interaction surface). Both capture paths —
         the native caption line AND the rolling strip — set `selectedPhrase`, so both
         open this same popup + the existing translate/save/replay pipeline. -->
    <Teleport
      v-if="selectedPhrase && popupMountEl && !firstRunLanguageOpen && !settingsWindowOpen"
      :to="popupMountEl"
    >
      <CapturePopup
        :phrase="selectedPhrase.text"
        :translation-state="captureTranslationState"
        :translation="captureTranslation"
        :limit="captureLimit"
        :limit-count="FREE_CARD_LIMIT"
        :looping="loopActive"
        :saved="cardSaved"
        :precise-timing="capturePreciseTiming"
        :words="captureKaraoke?.dispWords ?? null"
        :karaoke-index="captureKaraokeIndex"
        @play-again="onPlay"
        @loop="toggleLoop"
        @save="onSave"
        @close="clearSelection"
        @choose-language="onChooseLanguage"
        @go-pro="onCardsUpgrade"
      />
    </Teleport>
    <!-- Story 6.3 (AC-48): first-run language window. Until a language is set, the
         FIRST no-language selection opens this over-video window INSTEAD of the capture
         popup (mutually exclusive — the popup Teleport above is gated on
         !firstRunLanguageOpen). Shares the SAME caption-layer interaction host as the
         popup (popupMountEl, z 9000) — no extra rAF loop. Close/Esc is not a trap: the
         window shuts and the popup returns with the "Choose language" chip so the user
         can still save. The chip re-opens this same window (onChooseLanguage), AC-66. -->
    <Teleport v-if="popupMountEl && firstRunLanguageOpen && !settingsWindowOpen" :to="popupMountEl">
      <FirstRunLanguageWindow
        :open="firstRunLanguageOpen"
        :languages="languageOptions"
        :selected-code="settingsStore.nativeLanguage"
        @select="onFirstRunLanguageSelect"
        @close="onFirstRunLanguageClose"
      />
    </Teleport>
    <!-- Story 6.4 (AC-37): the redesign settings window — a centered in-page window over
         a dimmed background, opened from the CardsPanel header gear. Shares the same
         caption-layer host as the popup / first-run window (popupMountEl) — no extra rAF
         loop; mutually exclusive with them: the popup Teleport is gated on
         !settingsWindowOpen, and if the first-run window happened to be open (a
         no-language capture) the gear takes priority — first-run yields via its own
         !settingsWindowOpen gate and reappears when settings closes.
         Native-language picker (sub-screen) + Pause-on-hover toggle,
         both wired to the settings store so changes apply instantly (AC-38) and persist
         (AC-39). Offline (registered) → read-only + "Not synced" footer (Story 3.7). -->
    <Teleport v-if="popupMountEl && settingsWindowOpen" :to="popupMountEl">
      <!-- data-sa-theme="dark" (hard, not the live theme): on the watch page the
           settings window sits OVER the dark player, and over-video surfaces never
           theme (SRS §4.15, AC-80) — like YouTube's own player menus. The dashboard
           renders the same window with the live theme instead (Story 9.2). -->
      <SettingsWindow
        data-sa-theme="dark"
        :open="settingsWindowOpen"
        :native-language-code="settingsStore.nativeLanguage"
        :hover-to-pause="settingsStore.hoverToPause"
        :online="settingsStore.editable"
        :languages="languageOptions"
        @select-language="onSettingsSelectLanguage"
        @toggle-hover="settingsStore.setHoverToPause"
        @close="settingsWindowOpen = false"
      />
    </Teleport>
    <!-- Story 6.1: player notice banner — a quiet top-center notice INSIDE the player
         (its own caption-layer host, separate from the capture popup's). One banner at a
         time, driven by a fixed-priority computed: saved → limit → no-subtitles → offline.
         Teleported into #movie_player so it centres over the video and follows fullscreen.
         Replaces the old body-level ".degraded" Saved./Limit-reached lines. -->
    <Teleport v-if="bannerMountEl" :to="bannerMountEl">
      <PlayerBanner
        :status="bannerStatus"
        :limit-count="FREE_CARD_LIMIT"
        @dismiss="onBannerDismiss"
        @go-pro="onCardsUpgrade"
        @sign-in="openCardsAuth"
      />
    </Teleport>
    <!-- Story 6.2 (AC-64): one-time first-capture coach hint, pinned bottom-center just
         above the subtitle line and pointing down at it. Shares the SAME caption-layer
         notice host as the banner (no extra rAF loop) — the two never overlap spatially
         (banner top-center, hint bottom-center) and rarely coincide (the hint only shows
         before the first save, on a video that HAS subtitles). Visibility is driven by
         the component's own `:visible` prop (not a v-if on the Teleport) so its internal
         fade Transition actually plays on show/retire; at rest it renders nothing, so no
         permanent UI is left behind. Retires for good on first save or X. -->
    <Teleport v-if="bannerMountEl" :to="bannerMountEl">
      <FirstCaptureHint :visible="firstCaptureHintVisible" @dismiss="onFirstCaptureHintDismiss" />
    </Teleport>
    <!-- Rolling-subtitles Step 2: OUR real strip over the player, fed by the live
         transcript store + playback clock. Self-gates (Option-A floor): draws and
         hides the native line only while it has data, otherwise renders nothing. -->
    <RollingSubtitles
      :adapter="adapter"
      :capture-open="!!selectedPhrase"
      @capture="onStripCapture"
      @update:hovered="stripHovered = $event"
      @update:playback-active="stripPlaybackActive = $event"
    />
    <!-- Rolling-subtitles prototype Step 1: dev-only instrumentation overlay.
         Additive — renders no strip and never touches the native caption line.
         Stays available behind its flag for the ±150ms drift readout. -->
    <component :is="TranscriptDevOverlay" v-if="devOverlayEnabled && TranscriptDevOverlay" :adapter="adapter" />
    <!-- Story 5.2: redesign control-bar Cards button (Teleported into the player's
         control bar) + the slide-in CardsPanel it toggles. Additive alongside the MVP
         Sidebar (Variant A) — no Epic 1-4 regression. Rich panel wiring (footer
         priority, account dropdown, a dedicated Settings window, empty reasons, SPA
         filter polish) lands in Stories 5.3 / 6.x. -->
    <PlayerCardsControl :adapter="adapter" />
    <!-- Slide from the viewport's right edge. v-if (not just an off-screen transform)
         so the panel — and its copy of the card text — is ABSENT from the DOM while
         closed: keeps it from clashing with the MVP Sidebar's cards (Variant A). Vue
         <Transition> animates the mount/unmount via the transform classes below. -->
    <Transition
      :enter-active-class="$style.slideActive"
      :leave-active-class="$style.slideActive"
      :enter-from-class="$style.slideHidden"
      :leave-to-class="$style.slideHidden"
    >
      <!-- data-sa-theme drives the shared --sa-* tokens (DD-18): the panel is a
           page-level surface, so it follows YouTube's live theme (AC-79). -->
      <div v-if="uiStore.deckOpen" :class="$style.cardsSlide" :data-sa-theme="youTubeTheme">
        <CardsPanel
          :account="cardsAccount"
          :cards="cardsPanelCards"
          :filtered="uiStore.currentVideoOnly"
          :footer-status="cardsFooterStatus"
          :empty-reason="cardsEmptyReason"
          :saved-count="cardsSavedCount"
          :limit-count="FREE_CARD_LIMIT"
          :in-video-count="cardsInVideoCount"
          :email="cardsEmail"
          :avatar-label="cardsAvatarLabel"
          :pro="authStore.isPro"
          @play="onCardsPlay"
          @delete="onCardsDelete"
          @retry="onCardsRetry"
          @toggle-filter="uiStore.setCurrentVideoOnly(!uiStore.currentVideoOnly)"
          @open-settings="onCardsOpenSettings"
          :due-count="reviewDueCount"
          :review-available="reviewAvailable"
          @open-review="onReviewOpen"
          @close="uiStore.setDeckOpen(false)"
          @sign-in="openCardsAuth"
          @go-pro="onCardsUpgrade"
          @manage-subscription="onCardsManageSubscription"
          @sign-out="onCardsSignOut"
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
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted, nextTick, defineAsyncComponent } from 'vue'
import { SUPPORTED_LANGUAGES, type SupportedLanguageCode } from '@say-again/shared'
import { isEditableTarget } from '../../lib/keyboard/is-editable-target'
import CapturePopup, {
  type CaptureTranslationState,
} from '../../components/redesign/CapturePopup.vue'
import FirstRunLanguageWindow, {
  type LanguageOption,
} from '../../components/redesign/FirstRunLanguageWindow.vue'
import SettingsWindow from '../../components/redesign/SettingsWindow.vue'
// Shared theme tokens (DD-18) — one plain-CSS definition site for the --sa-*
// palette. Imported once here; WXT injects it into the say-again-ui shadow root
// and the caption-layer hosts copy it into theirs (readMainShadowCss).
import '../../lib/theme/theme-tokens.css'
import { useYouTubeTheme } from '../../lib/theme/use-youtube-theme'
import RollingSubtitles from '../../components/redesign/RollingSubtitles.vue'
import ReviewPlayer from '../../components/redesign/ReviewPlayer.vue'
import ReviewSheet from '../../components/redesign/ReviewSheet.vue'
import { useReviewSession } from '../../lib/review/use-review-session'
import CardsPanel, {
  type CardsPanelCard,
  type FooterStatus,
  type EmptyReason,
  type AccountState,
} from '../../components/redesign/CardsPanel.vue'
import PlayerCardsControl from '../../components/redesign/PlayerCardsControl.vue'
import PlayerBanner, { type BannerStatus } from '../../components/redesign/PlayerBanner.vue'
import FirstCaptureHint from '../../components/redesign/FirstCaptureHint.vue'
import { YouTubePlayerAdapter } from '../../lib/adapters/youtube-player-adapter'
import { useCaptionLayerHost } from '../../lib/player-ui/use-caption-layer-host'
import { resolveLoopEnd } from '../../lib/capture/loop-region'
import { findSelectionEndMs } from '../../lib/capture/timedtext'
import { phraseKaraoke } from '../../lib/capture/phrase-karaoke'
import { useLoop } from '../../lib/player-ui/use-loop'
import { useFragmentKaraoke } from '../../lib/player-ui/use-fragment-karaoke'
import {
  createMainWorldBodyTimingSource,
  listenCaptionAvailability,
  requestBufferedTranscript,
  requestAutoEnableCaptions,
  requestCaptionTracks,
} from '../../lib/capture/transcript-source-mainworld-body'
import { useTranscriptStore } from '../../stores/transcript'
import { useSubtitleCapture, type SelectedPhrase } from '../../lib/capture/use-subtitle-capture'
import { useHoverToPause } from '../../lib/capture/use-hover-to-pause'
import { usePhrasesStore, CardLimitReachedError, FREE_CARD_LIMIT } from '../../stores/phrases'
import * as cardsRepo from '../../lib/storage/cards-repository'
import {
  getRetryState,
  watchRetryState,
  type TranslationRetryState,
} from '../../lib/storage/translation-retry-repository'
import { MAX_ATTEMPTS } from '../../lib/translation/retry-pending'
// DD-41 / DW-147: "your cards have not reached the cloud". Read id-free — the sidebar
// has no user id and must not learn one (NFR13); the worker owns the per-account flag.
import {
  isAnyUploadPending,
  watchAnyUploadPending,
} from '../../lib/storage/merged-accounts-repository'
import type { TranslateRetryMessage } from '../../lib/messaging/translate-message'
import { useUiStore } from '../../stores/ui'
import { useSettingsStore } from '../../stores/settings'
import { useAuthStore } from '../../stores/auth'
import { useTranslation } from '../../lib/translation/use-translation'
import type { StoredCard, TranslationSnapshot } from '../../lib/storage/card'
import {
  consumePendingCardReplay,
  setPendingCardReplay,
} from '../../lib/storage/pending-card-replay-repository'
import {
  getReplayLatch,
  setReplayLatch,
  clearReplayLatch,
  type ReplayLatch,
} from '../../lib/storage/pending-card-replay-latch'
import {
  DEGRADED_SETTLE_MS,
  FLASH_NOTICE_MS,
  MAX_REPLAY_ATTEMPTS,
  NO_SUBS_SETTLE_MS,
  PENDING_REPLAY_POLL_MS,
  REPLAY_LATCH_TTL_MS,
} from '../../lib/tuning'
import type { AuthMessage } from '../../lib/messaging/auth-message'
import type { UpgradeMessage } from '../../lib/messaging/upgrade-message'
import { useAccountActions } from '../../lib/cards/use-account-actions'
// Analytics (DD-32, SRS §4.19). `track` is the ONE seam: from a content script it
// scrubs against the shared per-event allowlist and sends the worker one message — it
// never writes storage and never reaches a network. It cannot throw, cannot reject and
// cannot delay anything below, so no call site here needs to guard it.
import { track, trackError } from '../../lib/analytics/track'
// One definition site for "how many words", shared with the phrases store so
// `phrase_selected` and `phrase_saved` can never report the same phrase differently.
import { wordCount } from '../../lib/capture/word-count'

const degraded = ref(false)
// Story 6.3: whether the redesign first-run language window is open (replaces the MVP
// showFirstRun + FirstRunLanguagePrompt). Opened by the first no-language selection
// (AC-48) and by the capture popup's "Choose language" chip (AC-66).
const firstRunLanguageOpen = ref(false)
// Story 6.4: the redesign settings window, opened by the CardsPanel header gear.
// Ephemeral (opening settings is a transient gesture); persistence of the settings
// VALUES is the settings store's job. Shares the caption-layer host with the popup /
// first-run window and is mutually exclusive with them.
const settingsWindowOpen = ref(false)
// The full translatable list mapped to the window's {code, native, english} shape —
// SUPPORTED_LANGUAGES is the single source (shared); the window filters it itself.
const languageOptions = computed<LanguageOption[]>(() =>
  SUPPORTED_LANGUAGES.map((l) => ({ code: l.code, native: l.native, english: l.label })),
)
const replayError = ref(false)
let replayErrorTimer: ReturnType<typeof setTimeout> | null = null
const saveError = ref(false)
let saveFeedbackTimer: ReturnType<typeof setTimeout> | null = null
// ---- Story 6.1: player notice banner state --------------------------------------
// A transient "Saved!" flag: set true AFTER a successful local write, cleared when
// PlayerBanner self-dismisses (~2s). Deliberately NOT touched by clearSaveFeedback /
// the selectedPhrase watcher — that reactive-flush reset is exactly what made the old
// "Saved." banner (KI-1) never paint, so this flag lives outside that path.
const bannerSaved = ref(false)
// no-subtitles gate: `noSubsSettled` goes true after the NO_SUBS_SETTLE_MS grace
// (lib/tuning.ts §6) ONLY if we still have no transcript. Cleared the instant a
// transcript arrives. `noSubsDismissed` lets the user close the notice for this mount
// (a fresh /watch re-mount resets both).
const noSubsSettled = ref(false)
const noSubsDismissed = ref(false)
let noSubsTimer: ReturnType<typeof setTimeout> | null = null
// Story 8.2 robustness: the ad-aware poll that opens a pending deck replica. Cleared
// on unmount (this component's poll stops) — but the latch itself survives, so the
// NEXT mount (a hydration/ad remount) re-arms and re-opens.
let pendingReplayTimer: ReturnType<typeof setTimeout> | null = null
// Story 10.1 (DD-20): the "Subtitles not detected." notice must not flash from a
// one-shot check at mount before the player has hydrated, and must never STICK once
// a player appears. Only surface the notice if the player is STILL absent after the
// DEGRADED_SETTLE_MS grace (lib/tuning.ts §6); then a self-heal poll clears it the
// moment a player shows up. With the mount now gated on the player (index.ts), on a
// real watch page the player is already present here and neither timer ever arms — the
// notice becomes a genuine "the page settled and there is really no player" statement
// (timeout/page-complete mounts only).
let degradedSettleTimer: ReturnType<typeof setTimeout> | null = null
let degradedHealTimer: ReturnType<typeof setInterval> | null = null
// Story 10.2 (DD-21): a same-video card "play" pressed while an ad is showing must not
// seek the ad's <video>; the seek is deferred until the ad ends. Bounded by
// REPLAY_LATCH_TTL_MS so a stuck ad never spins forever; cleared on unmount and reset
// by a newer click.
let cardsPlayAdTimer: ReturnType<typeof setTimeout> | null = null
let cardsPlayAdDeadline = 0
let unwatchCards: (() => void) | null = null
let unwatchRetry: (() => void) | null = null
let unwatchUploadPending: (() => void) | null = null

// DD-41: the sign-in bulk upload has not (yet) put this device's cards in the cloud.
// The worker keeps the flag; this is the sidebar's live copy of it, primed on mount and
// kept current by the storage watch, exactly like the translation-retry map above.
const cardsUploadPending = ref(false)

// Cards whose background translation has exhausted its automatic retries
// (attempts >= MAX_ATTEMPTS) — they stay translation_status='pending' forever, so
// without this they'd render "Translating…" indefinitely. Derived reactively from the
// worker-owned local:translation-retry map; feeds the CardsPanel "Translation failed"
// state so the user can manually Retry. Only pending cards can be "failed" (done cards
// dropped their entry).
const stalledIds = ref<Set<string>>(new Set())
function applyRetryState(state: TranslationRetryState) {
  const next = new Set<string>()
  for (const [id, entry] of Object.entries(state)) {
    if (entry.attempts >= MAX_ATTEMPTS) next.add(id)
  }
  stalledIds.value = next
}
const adapter = new YouTubePlayerAdapter()
// Live YouTube theme ('dark' | 'light') for the page-level surfaces (DD-18).
const { theme: youTubeTheme } = useYouTubeTheme()
const phrasesStore = usePhrasesStore()
const uiStore = useUiStore()
const settingsStore = useSettingsStore()
const authStore = useAuthStore()
const { translationState, translate, resetTranslation, presetTranslation } = useTranslation()
// Worker→content push listener (AC15): the only push in the otherwise-pull model.
let authMessageListener: Parameters<typeof browser.runtime.onMessage.addListener>[0] | null = null
// PROTOTYPE: json3 transcript via main-world sniffer (raw response body).
// Rolling-subtitles Step 1: the same parsed transcript is now ALSO published to a
// reactive store (words + line/cue structure) for the dev overlay — the MVP
// selection-timing behavior of the source is unchanged.
const transcriptStore = useTranscriptStore()

// Step 3 dev switch (feasibility §4.6) — DEV BUILDS ONLY. With
// `localStorage.setItem('sayagain-force-transcript-miss','1')` the pipeline behaves
// as if NO transcript was captured — the sink below drops every parsed body (live
// AND buffer-replayed), so the store stays empty, the strip never draws, and the
// native caption line stays visible. Lets us test the Option-A floor on ANY video
// without hunting for a naturally-missing one. Guarded by `import.meta.env.DEV` so a
// production build compiles the whole switch out (Story 5.1: no dev/state toggles in
// the shipped extension) — the localStorage flag does nothing on a shipped build.
function forceTranscriptMiss(): boolean {
  if (!import.meta.env.DEV) return false
  try {
    return localStorage.getItem('sayagain-force-transcript-miss') === '1'
  } catch {
    return false
  }
}

// DW-71 dev switch (DEV BUILDS ONLY, same discipline as force-miss above). With
// `localStorage.setItem('sayagain-force-no-caption-tracks','1')` we rewrite the sniffer's
// answer to a POSITIVE ZERO — not to "unknown", which would change nothing, since an
// unknown count counts as still trying (see the transcript store's `stillTrying`). It
// rides on the answer rather than replacing the request so it cannot mask a broken wire:
// if the sniffer never answers, this flag has nothing to rewrite and the skeleton keeps
// shimmering, which is the truth about that build.
// Paired with force-miss it is how the third state is reached by hand: force-miss alone
// on a captioned video shows the shimmering skeleton, and adding this one turns it into
// the plain "No subtitles here" notice — no hunting for a genuinely captionless video.
// Compiled out of a production build (`import.meta.env.DEV`), so the flag does nothing in
// the shipped extension.
function forceNoCaptionTracks(): boolean {
  if (!import.meta.env.DEV) return false
  try {
    return localStorage.getItem('sayagain-force-no-caption-tracks') === '1'
  } catch {
    return false
  }
}

// The sink for parsed transcripts. Gated centrally here so BOTH paths that can
// populate the store — a live json3 capture and a buffered replay on mount — honor
// the force-miss switch identically.
const timingSource = createMainWorldBodyTimingSource((t) => {
  if (forceTranscriptMiss()) return
  transcriptStore.setTranscript(t)
})

// DW-71: the MAIN-world sniffer's answers to "does this video have caption tracks?"
// and "have we stopped trying?". Together they decide whether a video with no
// transcript yet gets the shimmering skeleton (still coming) or the plain "No
// subtitles here" notice (nothing to come) — the store's `stillTrying`. Note the
// asymmetry recorded there: only a POSITIVE "zero tracks" or exhausted attempts hand
// the notice through; an answer we never got leaves us shimmering, because waiting
// costs a few seconds and accusing costs the truth.
// Both messages are tagged with their videoId and the store drops any that do not
// match the video on screen, so an answer arriving after an SPA navigation cannot
// decide the next video's fate.
const stopCaptionAvailability = listenCaptionAvailability({
  onCaptionTracks: ({ videoId, count }) =>
    transcriptStore.setCaptionTracks({ videoId, count: forceNoCaptionTracks() ? 0 : count }),
  onAutoCaptionsExhausted: ({ videoId }) => transcriptStore.markAutoCaptionsExhausted(videoId),
  // SRS §4.19 (`subtitle_conflict_detected`) — the MAIN-world sniffer could not tie any
  // of a multi-audio video's ASR tracks to the audio being played, so the captions on screen may not be the language
  // being spoken. The handler takes NO arguments and the value below is this file's own
  // literal: the window channel it arrives on is writable by YouTube's own scripts and
  // by any other extension in the page, so the event is CONSTRUCTED here rather than
  // forwarded from a message. Nothing about what to send comes from the page.
  onAsrTrackMismatch: () => track('subtitle_conflict_detected', { kind: 'asr_track_mismatch' }),
})

// Dev-only instrumentation overlay — DEV BUILDS ONLY. The overlay component is pulled
// in through a DEV-gated dynamic import so a production build tree-shakes it out
// entirely (its `import.meta.env.DEV ? … : null` branch folds to null in prod, and the
// dead `import()` is dropped from the bundle); `devOverlayEnabled` is likewise just
// `import.meta.env.DEV`. There is deliberately NO production `localStorage` escape
// hatch anymore — Story 5.1 requires no dev/state toggles in the shipped extension.
const TranscriptDevOverlay = import.meta.env.DEV
  ? defineAsyncComponent(() => import('../../components/dev/TranscriptDevOverlay.vue'))
  : null
const devOverlayEnabled = import.meta.env.DEV

const { selectedPhrase, clearSelection } = useSubtitleCapture(adapter, timingSource)

// Rolling-subtitles Step A: capture from OUR strip. The strip hides the native
// caption line, so the MVP's select-the-native-text gesture can't reach the text
// anymore. A drag-selection on the strip arrives here as a ready SelectedPhrase; we
// write it into the SAME `selectedPhrase` the native path uses, so the existing
// watcher below (translate / first-run) and the PhraseCard + onSave/onPlay pipeline
// handle it unchanged — nothing about storage or translation is reimplemented.
const stripHovered = ref(false)
// True while the strip's whole-line pill is replaying or looping — folded into the
// hover-to-pause suppression so an active strip loop/replay isn't interrupted by hovering
// the subs (redesign #1). Fed up from RollingSubtitles via update:playbackActive.
const stripPlaybackActive = ref(false)
// True while a phrase captured FROM THE STRIP has its popup open — keeps the video
// paused through the whole hover → select → Save/close interaction even after the
// cursor leaves the strip. Scoped to strip captures, so native-line behavior is
// untouched. Cleared when the selection is dismissed (watcher below).
const stripCaptureOpen = ref(false)
// `phrase_selected`'s `source` (SRS §4.19), carried as a one-shot mark rather than read
// off UI state at the moment the watcher runs. `stripCaptureOpen` looks like it would answer the same
// question and does not: a native capture that replaces a strip capture without passing
// through null leaves that flag true, and the selection would be reported as a strip
// one. This mark is set by the strip path only, read once, and reset to `native`, so it
// describes the capture that just happened rather than the surface's lingering state.
let nextCaptureSource: 'native' | 'strip' = 'native'

function onStripCapture(phrase: SelectedPhrase) {
  nextCaptureSource = 'strip'
  selectedPhrase.value = phrase
  stripCaptureOpen.value = true
}

// ---- Story 5.4: redesign capture popup (over-video, wired to translate/save/loop) ----
// The popup lives in a caption-layer host inside #movie_player so it centres over the
// video and follows fullscreen; z 9000 keeps it above the strip and the native chrome
// (it's an interaction surface, unlike the under-chrome strip).
const { mountEl: popupMountEl } = useCaptionLayerHost(adapter, {
  zIndex: 9000,
  attr: 'data-sayagain-popup',
})

// Story 6.1: a SECOND caption-layer host for the notice banner — separate from the
// popup host so the top-center notice and the centred capture popup never share a node
// or fight for z-order. Under the popup (8500 < 9000): the popup is the interaction
// surface, the banner is just a notice.
const { mountEl: bannerMountEl } = useCaptionLayerHost(adapter, {
  zIndex: 8500,
  attr: 'data-sayagain-banner',
})

// The one notice on screen, chosen by FIXED priority (highest first):
//   saved         — a just-completed save (transient, self-hides ~2s)
//   activating-pro— a Go Pro checkout is being confirmed (poll running); outranks
//                   'limit' so the cap notice doesn't flicker while we wait for Pro
//   limit         — the free card cap is reached (persistent until a card is deleted)
//   no-subtitles  — this video has no transcript, gated by a settle delay (see above)
//   offline       — a signed-in user whose profile is unreachable (read-only)
// null → nothing renders. Each condition auto-clears when its underlying state flips,
// so the banner follows real store state with no manual teardown.
// Two distinct connectivity signals, derived from the translate result (the backend
// touchpoint that fires while the user is actively capturing phrases):
//   - network_error → we couldn't reach the backend at all → a plain "Offline".
//   - service_unavailable (503) → we DID reach it and it answered "temporarily
//     unavailable" (backend up — e.g. the translation vendor is down) → "Server problem".
// A 503 is NOT offline: you're online, and cards still sync via /cards. Both clear on the
// next successful translate (and on any session change — see the auth listener). Kept off
// the profile read-only signal on purpose: that governs the settings window only, so the
// player banner/footer stay precise about network vs server.
const translateOffline = ref(false)
const translateServerProblem = ref(false)
watch(
  () => translationState.value,
  (st) => {
    if (st.status === 'done') {
      translateOffline.value = false
      translateServerProblem.value = false
    } else if (st.status === 'error' && st.code === 'network_error') {
      translateOffline.value = true
      translateServerProblem.value = false
    } else if (st.status === 'error' && st.code === 'service_unavailable') {
      translateServerProblem.value = true
      translateOffline.value = false
    }
  },
)
// "Server problem" (a 503) is a signed-in-only notice; an anonymous user gets only the
// plain "Offline" (network) notice.
const serverProblem = computed(() => authStore.signedIn && translateServerProblem.value)
const offline = computed(() => translateOffline.value)

// SRS §4.19 (`subtitles_unavailable`) — the SETTLED verdict that this video has no
// usable subtitles, defined once and used twice: the banner reads it below, and the analytics watcher further down
// raises `subtitles_unavailable` off it.
//
// Deliberately WITHOUT the two things the banner adds on top. `noSubsDismissed` is the
// person closing a notice, which does not un-settle the verdict; and the banner's fixed
// priority can bury 'no-subtitles' under 'limit' or 'session-lost', which would make the
// count depend on what else happened to be on screen. Both would undercount, silently.
//
// It is the settled state, never the in-flight guess: `noSubsSettled` is the 4 s grace,
// and `stillTrying` is DW-71's honesty term — an unknown track count means we are still
// waiting, not that the video has none.
const noSubtitlesSettled = computed(
  () => noSubsSettled.value && !transcriptStore.captured && !transcriptStore.stillTrying,
)

// Raised once per mounted video, the moment that verdict settles. The latch is belt and
// braces — the settle flag is cleared for good by a transcript arriving — but a metric
// that can double-count on a reactive re-evaluation is not worth the two lines saved.
let noSubtitlesReported = false
watch(noSubtitlesSettled, (settled) => {
  if (!settled || noSubtitlesReported) return
  noSubtitlesReported = true
  track('subtitles_unavailable', {
    // The two ways the question closes, and they are genuinely different products of a
    // failure: `no_tracks` is YouTube's own answer that this video declares no captions
    // at all (nothing is wrong), while `attempts_exhausted` means it may well have them
    // and we never got one — which is the case a rising rate would be telling us about.
    reason: transcriptStore.noCaptionTracks ? 'no_tracks' : 'attempts_exhausted',
    // Measured from the moment the wait for THIS video began — the store's own mark,
    // restarted per video in `reset()`, so an SPA navigation never hands the next video
    // the previous one's clock.
    waited_ms: Math.max(0, Date.now() - transcriptStore.waitStartedAtMs),
  })
})

const bannerStatus = computed<BannerStatus | null>(() => {
  if (bannerSaved.value) return 'saved'
  // An involuntary sign-out (dead refresh token) — the app can't recover on its own, so
  // it must prompt to sign in again. Ranked right after the transient 'saved' so it isn't
  // buried under the passive info states. (Its own condition, sessionLostPrompt, is only
  // set on an 'expired' session-changed push and auto-clears once a session is re-established.)
  if (authStore.sessionLostPrompt) return 'session-lost'
  if (activatingPro.value) return 'activating-pro'
  if (phrasesStore.atLimit) return 'limit'
  // DW-71: hold this notice back while a transcript may still land — that is exactly
  // when it lies, telling someone whose video carries dozens of caption tracks that it
  // has none. The shimmering skeleton in the caption layer (RollingSubtitles) covers
  // that window instead; the two are gated on the SAME `stillTrying`, so they can never
  // both show and never both hide. Once we stop trying, this notice returns — an
  // endless shimmer would be its own lie.
  if (noSubtitlesSettled.value && !noSubsDismissed.value) return 'no-subtitles'
  // A 503 from the backend (reached but erroring) → "Server problem" (signed-in only); no
  // connectivity (network_error) → a plain "Offline", same wording for both audiences.
  if (serverProblem.value) return 'server-problem'
  if (offline.value) return 'offline'
  return null
})

// PlayerBanner emits `dismiss` for the two dismissible states: the 'saved' notice fires
// it on its own ~2s timer, and 'no-subtitles' fires it from its X button. Route each to
// the right flag based on which notice is currently up.
function onBannerDismiss() {
  if (bannerStatus.value === 'saved') bannerSaved.value = false
  else if (bannerStatus.value === 'no-subtitles') noSubsDismissed.value = true
  // session-lost: the user dismissed the "sign in again" notice — keep watching with
  // local-only cards. dismissPrompt() clears the flag; it re-appears on the next
  // involuntary sign-out, and a real sign-in clears it automatically (auth.ts).
  else if (bannerStatus.value === 'session-lost') authStore.dismissPrompt()
}

// Story 6.2 (AC-64) + redesign fix: show the first-capture coach hint while there's a
// live transcript to point at, until the user has engaged with capture once — NOT gated
// on the card count (Lev's fix #12). `firstCaptureHintDone` (persisted in local:ui) is
// the permanent off-switch, set on the FIRST save or on dismiss. Because it's a persisted
// flag (not the live card count), deleting every card later never resurrects the hint.
const firstCaptureHintVisible = computed(
  () => !uiStore.firstCaptureHintDone && transcriptStore.captured,
)

// X on the hint → retire it permanently (AC-64), same off-switch as the first save.
function onFirstCaptureHintDismiss() {
  uiStore.markFirstCaptureHintDone()
}

// Map the MVP translation state → the popup's three visual states. No native language
// set → the "Choose language" chip; the spinner while loading; a quiet "Translation
// unavailable" on a failed/offline translate (worker 503) — parity with the MVP card,
// not a silent blank line; otherwise the translated text.
const captureTranslationState = computed<CaptureTranslationState>(() => {
  // Story 8.2 edge: a deck replica carries its stored translation even when no native
  // language is set NOW — don't let the "Choose language" chip mask it.
  if (!settingsStore.nativeLanguage && !selectedPhrase.value?.preset?.translation)
    return 'no-language'
  const status = translationState.value.status
  if (status === 'loading') return 'loading'
  if (status === 'error') return 'error'
  return 'translated'
})
const captureTranslation = computed(() =>
  translationState.value.status === 'done' ? translationState.value.text : null,
)
const captureLimit = computed(() => phrasesStore.atLimit)
// Play again / Loop are meaningful only with per-word timing. Hide them ONLY when we KNOW
// the transcript is line-level (a whole-block / manual json3 track — captured but not
// per-word); with no transcript at all the native capture still has a usable fallback
// timestamp, so keep them (redesign fix for whole-sentence-block captions).
const capturePreciseTiming = computed(() => !transcriptStore.captured || transcriptStore.perWord)

function onChooseLanguage() {
  // AC-66: the popup's "Choose language" chip re-opens the same first-run window.
  firstRunLanguageOpen.value = true
}

// Loop / replay of the captured phrase between its start and the end of its transcript
// cue (or a fixed span when there is no transcript). Uses the shared useLoop composable
// (same mechanism as the strip's control-bar pill). `fragmentPlaybackActive` is true while
// the fragment is replaying or looping — folded into the hover-to-pause suppression below.
// Stops on a new/cleared selection (watch below) or unmount (onScopeDispose in the composable).
const {
  active: fragmentPlaybackActive,
  looping: loopActive,
  replay: replayFragment,
  toggleLoop: toggleFragmentLoop,
  stop: stopLoop,
} = useLoop(adapter)

// End (sec) of a captured PHRASE for loop/replay: the spoken end of the phrase's LAST
// word (per-word timing), NOT the enclosing cue's boundary — so a sub-phrase stops at the
// phrase instead of running into the next line, and a phrase spanning two lines plays
// through to its real end on the second line (redesign phrase-loop fix). Falls back to the
// cue boundary / fixed span when there's no per-word timing (manual captions / no transcript).
function fragmentEndSec(text: string, startSec: number): number {
  return resolveLoopEnd({
    cueStartsMs: transcriptStore.cues.map((c) => c.startMs),
    startSec,
    words: transcriptStore.words,
    phraseText: text,
  })
}

// Loop button on the capture popup: toggle the continuous loop (a second press stops it
// and resumes playback).
function toggleLoop() {
  const phrase = selectedPhrase.value
  if (!phrase) return
  toggleFragmentLoop(phrase.timestamp, fragmentEndSec(phrase.text, phrase.timestamp))
  // SRS §4.19 (`phrase_replayed`) — only the press that STARTS a loop is a replay. The second press stops it
  // and resumes the video, which is the opposite gesture, and counting it would report
  // exactly twice as many loops as happened. `loopActive` is useLoop's own `looping`
  // ref, so it is true after this call precisely when a loop is now running — which
  // also excludes the case where there was no player and the loop never began.
  if (loopActive.value) track('phrase_replayed', { surface: 'capture_loop' })
}

// Story 8.3 (FR30, AC-78): the captured phrase's per-word karaoke timeline for the
// in-card sand highlight. A computed, so a deck replica (Story 8.2) that opened
// BEFORE the destination transcript arrived gains the karaoke the moment the words
// land. Gated on perWord — a line-level track has no per-word signal (the pure
// module also guards a degenerate all-equal timeline). All mismatches → undefined →
// the popup renders the plain phrase (never a misaligned highlight).
const captureKaraoke = computed(() => {
  const phrase = selectedPhrase.value
  if (!phrase || !transcriptStore.perWord) return undefined
  return phraseKaraoke(phrase.text, transcriptStore.words, phrase.timestamp * 1000)
})
// The highlight clock runs only while the fragment is replaying/looping; during the
// loop's silent gap the player clock rests just before the segment end, so the pill
// rests on the last word — the shadowing beat. Inactive → −1 (no pill).
const { karaokeIndex: captureKaraokeIndex } = useFragmentKaraoke(
  adapter,
  fragmentPlaybackActive,
  () => captureKaraoke.value?.startsMs,
)

// A modal capture surface being open forces the video paused REGARDLESS of the
// hover-to-pause setting (redesign fix): the capture popup (selectedPhrase) so you can
// read/decide on the frame you grabbed, and the first-run language window so the
// captured phrase isn't lost while you pick a language. Play again / Loop still play.
const captureSurfaceOpen = computed(() => !!selectedPhrase.value || firstRunLanguageOpen.value)
// Step A: hovering our strip (or holding a strip capture popup open) pauses the
// video too — the native line is hidden, so this is the redesign's default-ON
// hover-to-pause, reusing the same composable/guard as the native path.
useHoverToPause(
  adapter,
  () => settingsStore.hoverToPause,
  () => false, // (the old interaction-overlay path is now covered by forcePause below)
  () => stripHovered.value || stripCaptureOpen.value,
  () => captureSurfaceOpen.value,
  // An active loop/replay (fragment popup OR strip pill) owns playback → suppress hover.
  () => fragmentPlaybackActive.value || stripPlaybackActive.value,
)

// Post-upgrade activation poll (Story 4.3): a webhook writes subscription_status=active
// seconds-to-tens-of-seconds after checkout, with no push to the extension. Arming this
// on Go Pro re-pulls the profile on a bounded schedule until the account reads Pro, so a
// paid user flips to Pro on their own without a manual reload (fixes the single-pull race
// the foreground refresh alone loses). `activatingPro` drives the banner notice.
// The shared account-actions seam (Story 9.2 extraction): Sign in / Go Pro /
// Manage subscription / Sign out + the post-upgrade activation poll and the
// foreground profile re-pull. One implementation for both containers (this watch
// App and DashboardApp) — the flows and failure copy cannot drift.
const accountActions = useAccountActions({ authStore, uiStore })
const activatingPro = accountActions.activating
// Template handler names kept (CapturePopup / PlayerBanner / CardsPanel bind them).
const openCardsAuth = accountActions.openAuth
const onCardsUpgrade = accountActions.upgrade
const onCardsManageSubscription = accountActions.manageSubscription
const onCardsSignOut = accountActions.signOut

// ---- Story 5.2: control-bar Cards button + slide-in CardsPanel --------------------
// The button (PlayerCardsControl) toggles uiStore.deckOpen — the SAME state the
// dashboard's right-edge tab toggles, so an open deck follows the user (DD-30); the panel below
// reads the same real cards/filter the MVP Sidebar does, so behaviour matches Epic
// 1-4. Read once at setup: the app re-mounts per /watch SPA navigation, so this
// re-reads the new video each time — what makes the "current video only" filter
// auto-update without a reload (mirrors Sidebar).
const currentVideoId = adapter.getCurrentVideoInfo().videoId

// 'loading' while the first session/profile pull is still resolving (avoids the cold-load
// "Sign in" → profile flash) OR while a post-upgrade activation is confirming the plan —
// both are moments the account state is genuinely unknown, so show a spinner not a stale
// affordance. Once ready and not activating, it's the real guest/signed-in state.
const cardsAccount = computed<AccountState>(() => {
  if (!authStore.ready || activatingPro.value) return 'loading'
  return authStore.signedIn ? 'signedIn' : 'guest'
})

// Real footer + account-menu data (code-review 5.2 #1): without these the panel falls
// back to CardsPanel's mockup defaults ("14/100", the sample email) and shows the user
// false numbers + a stranger's address. The footer STATUS priority (limit/no-subtitles/
// offline) is still Story 5.3 — here we only feed the real count + identity.
const cardsSavedCount = computed(() => phrasesStore.count)
const cardsInVideoCount = computed(() => phrasesStore.cardsForVideo(currentVideoId).length)
const cardsEmail = computed(() => authStore.email ?? '')
const cardsAvatarLabel = computed(() =>
  authStore.email ? authStore.email[0]!.toUpperCase() : 'U',
)

// Story 5.3: footer status line with the FIXED priority limit → no-subtitles →
// server-problem → offline, falling back to the normal "auto" count. `limit` = the
// effective card cap is reached (phrasesStore.atLimit, subscription-aware); `subtitles` =
// this video has no captured transcript; `server-problem` = a 503 from the backend
// (signed-in); `offline`/`offline-anon` = no connectivity. Derived from the same
// translate signals the banner uses — no new tracking.
const cardsFooterStatus = computed<FooterStatus>(() => {
  if (phrasesStore.atLimit) return 'limit'
  // DW-71: the panel footer carries the SAME "No subtitles here" wording as the player
  // notice, so it tells the same lie in the same moment. Held back by the same term —
  // while a transcript may still land the footer falls through to the plain card count,
  // which claims nothing about the video.
  if (!transcriptStore.captured && !transcriptStore.stillTrying) return 'subtitles'
  // 503 (backend reached but erroring) → "Server problem" (signed-in). No connectivity →
  // signed-in "Not synced" (cards sync when back online); anonymous "Offline" (an anon
  // never syncs, so "Not synced" would mislead).
  //
  // The sign-in upload having failed shows the SAME state (DD-41 / B4, Lev's call): the
  // cards are safe on the device but are not in the cloud, and the cause on our side is
  // the same class of thing — the backend refused or could not be reached. Reusing the
  // existing state costs no new string and no new permission; what it cannot do is
  // reach a user who signs in and closes the browser, since this line only exists while
  // a YouTube page with the sidebar is open.
  if (serverProblem.value || cardsUploadPending.value) return 'server-problem'
  if (offline.value) return authStore.signedIn ? 'offline' : 'offline-anon'
  return 'auto'
})

// Story 5.3: empty-state hint. With the "current video only" filter ON and no cards for
// this video, show the "none in this video — turn off the filter" hint; otherwise the
// onboarding hint.
const cardsEmptyReason = computed<EmptyReason>(() =>
  uiStore.currentVideoOnly ? 'inVideo' : 'onboarding',
)

// Real cards mapped to the panel's presentational shape (fields 1:1 from StoredCard).
const cardsPanelCards = computed<CardsPanelCard[]>(() => {
  const list = uiStore.currentVideoOnly
    ? phrasesStore.cardsForVideo(currentVideoId)
    : phrasesStore.byNewest
  return list.map((c) => ({
    id: c.id,
    phrase_text: c.phrase_text,
    translation: c.translation,
    translation_lang: c.translation_lang,
    translation_status: c.translation_status,
    video_title: c.video_title,
    // A pending card whose retries are exhausted → surface a "Translation failed"
    // state with a Retry action instead of a perpetual "Translating…".
    failed: c.translation_status === 'pending' && stalledIds.value.has(c.id),
  }))
})

// Manual "Retry" for a stalled card (redesign): ask the worker to reset the backoff and
// run an immediate pass. Fire-and-forget — the card drops out of `stalledIds` reactively
// (via the retry-state watcher) the moment the worker clears the entry, so it flips back
// to "Translating…" on its own; no local optimistic state needed.
function onCardsRetry(id: string) {
  const msg: TranslateRetryMessage = { type: 'translate/retry', id }
  browser.runtime.sendMessage(msg).catch((err) => console.error('[SayAgain] retry translation failed', err))
}

// Story 8.2 (FR29): open the capture popup as a REPLICA of a saved card — the same
// selectedPhrase path as a live capture, with the stored translation carried as a
// preset (the watcher below shows it with NO translate call, T-59) and the saved
// (green-check) state. x/y are unused by the popup (it self-centres in the caption
// layer), so 0/0 is safe for a synthetic phrase.
//
// ANALYTICS NOTE (SRS §4.19): this deliberately raises NO `phrase_selected`. The replica
// travels down the same `selectedPhrase` path as a live capture, but it carries a
// `preset`, and the watcher at the bottom of this file uses exactly that to tell a human
// selecting text from a saved card being reopened. Do not "fix" the watcher's guard: a
// replica is a replay, and the card may have been saved on another device by someone who
// never made a selection on this one.
function openCardReplica(card: StoredCard) {
  selectedPhrase.value = {
    text: card.phrase_text,
    timestamp: card.timestamp_seconds,
    x: 0,
    y: 0,
    preset: {
      translation: card.translation_status === 'done' ? card.translation : null,
      lang: card.translation_lang,
      cardId: card.id,
    },
  }
}

// The precise spoken end (sec) of the card's PHRASE in the current transcript, or
// undefined when it can't be placed — either yet (the destination transcript is still
// loading) or at all (manual / line-level captions). This is exactly resolveLoopEnd's
// per-word branch; surfacing it lets the cross-video replay tell a real phrase end from
// resolveLoopEnd's whole-line FALLBACK, so it can wait for the timing instead of
// replaying the entire caption line.
function precisePhraseEndSec(card: StoredCard): number | undefined {
  const endMs = findSelectionEndMs(transcriptStore.words, card.phrase_text, card.timestamp_seconds * 1000)
  return endMs !== undefined && endMs / 1000 > card.timestamp_seconds ? endMs / 1000 : undefined
}

// Cross-video arrival (DD-17): on the destination page the transcript lands AFTER the
// video is ready, so replaying immediately would use resolveLoopEnd's fallback — the
// whole caption line — instead of the saved phrase. WAIT (bounded) for the per-word
// timing so the replay covers exactly the phrase and then pauses, like Loop / Play
// again. The card is open meanwhile, which force-pauses the video, so waiting costs the
// user nothing. On a manual / line-level track (never precise) or once the deadline
// passes, replay with the fallback end — still better than nothing. Also keeps retrying
// while the player <video> is briefly missing. Stops the moment the user moves on.
function replayPendingCard(card: StoredCard, attempt = 0) {
  if (selectedPhrase.value?.preset?.cardId !== card.id) return
  const preciseEnd = precisePhraseEndSec(card)
  // Hold off while the transcript is still loading (no precise end yet) — but not past
  // the deadline, so a captionless / line-level video still replays (with the fallback).
  if (preciseEnd === undefined && attempt < MAX_REPLAY_ATTEMPTS) {
    setTimeout(() => replayPendingCard(card, attempt + 1), 500)
    return
  }
  const end = preciseEnd ?? fragmentEndSec(card.phrase_text, card.timestamp_seconds)
  if (replayFragment(card.timestamp_seconds, end)) return
  if (attempt >= MAX_REPLAY_ATTEMPTS) return
  setTimeout(() => replayPendingCard(card, attempt + 1), 500)
}

// Story 8.2 (cross-video replay, robustness): resolve a pending deck replay for the
// video we just mounted on. Prefer the in-memory latch — it survives YouTube's
// hydration/ad remounts (which rebuild this whole app); otherwise consume the one-shot
// reload-surviving record and latch it. Either way, hand off to the ad-aware opener.
async function resolvePendingReplay(mountVideoId: string) {
  let latch = getReplayLatch()
  if (latch && latch.videoId !== mountVideoId) {
    // Latched for a different video (the user SPA-navved elsewhere): retire it.
    clearReplayLatch()
    latch = null
  }
  if (!latch) {
    const rec = await consumePendingCardReplay(mountVideoId)
    if (!rec) return
    latch = { cardId: rec.cardId, videoId: rec.videoId, expiresAt: Date.now() + REPLAY_LATCH_TTL_MS }
    setReplayLatch(latch)
  }
  armPendingReplay(latch)
}

// Open the replica ONLY once the REAL target video is on screen — never over a
// pre-roll/mid-roll ad or mid-hydration (the user asked for the card to appear AFTER
// the ad). Polls until: still the right video, no ad, the player is rendered, and the
// document has finished loading. Bounded by the latch's expiry so a stuck ad never
// spins forever. Re-armed fresh on every remount; its timer is cleared on unmount
// while the latch persists, so the next mount picks up where this one left off.
function armPendingReplay(latch: ReplayLatch) {
  const attempt = () => {
    pendingReplayTimer = null
    const current = getReplayLatch()
    if (!current || current.cardId !== latch.cardId) return // dismissed / superseded
    if (Date.now() >= current.expiresAt) {
      clearReplayLatch()
      return
    }
    const ready =
      adapter.getCurrentVideoId() === current.videoId &&
      !adapter.isAdPlaying() &&
      !!adapter.getPlayerRoot() &&
      document.readyState === 'complete'
    if (!ready) {
      pendingReplayTimer = setTimeout(attempt, PENDING_REPLAY_POLL_MS)
      return
    }
    const card = phrasesStore.cards.find((c) => c.id === current.cardId)
    if (!card) {
      clearReplayLatch()
      return
    }
    // Re-show the replica (a remount cleared the previous component's selectedPhrase);
    // fire the one-time replay only on the FIRST open so a later remount doesn't yank
    // playback back to the phrase start.
    openCardReplica(card)
    if (!current.opened) {
      current.opened = true
      // SRS §4.19 (`phrase_replayed`) — `deck_cross_video`, raised HERE on the destination page rather than
      // at the click that started the jump. A cross-video jump is a full reload: the
      // event raised beside `adapter.navigateTo` would be racing the page's own
      // teardown, which is the one residual DD-32 names, and it would count intents
      // rather than replays (a jump the person abandons, a handoff record that expires
      // behind a long ad). This branch runs once per jump — `opened` is on the latch,
      // which survives YouTube's hydration and ad remounts — and it runs at the moment
      // the phrase actually plays.
      track('phrase_replayed', { surface: 'deck_cross_video' })
      nextTick(() => replayPendingCard(card))
    }
  }
  attempt()
}

// Play / delete mirror Sidebar.onPlay / onDelete (same-video seek vs cross-video
// navigate; permanent delete). The panel emits the card id, so resolve the card.
// Story 8.2 (AC-76/AC-77): playing a card also reopens it as a capture-popup replica —
// same video synchronously; cross video through the one-shot storage handoff (DD-17).
// Open the replica, then replay the saved fragment ONCE and leave it paused at the end
// (redesign #2 — the user resumes). The replay starts AFTER the selectedPhrase watcher's
// flush: its stopLoop() would otherwise kill the just-started playback. No player video
// → the same non-blocking notice.
async function openSameVideoReplica(card: StoredCard) {
  openCardReplica(card)
  await nextTick()
  if (!replayFragment(card.timestamp_seconds, fragmentEndSec(card.phrase_text, card.timestamp_seconds))) {
    uiStore.flash("Couldn't replay — player not found.")
    return
  }
  // SRS §4.19 (`phrase_replayed`) — `deck_same_video`, counted HERE and not at the press, because this is the
  // line at which the phrase actually started playing. It is still ONE call site for the
  // whole same-video path: the immediate branch and the ad-deferred poll both arrive
  // through this function, so nothing can drift. Counting the press instead would count
  // three things that are not replays — a press that found no player (the person gets
  // "Couldn't replay" and we would have recorded a replay), a jump behind an ad the poll
  // eventually gives up on, and one the person navigates away from — and it would make
  // this surface the only one of the six that counts intent, so `deck_same_video` could
  // not be compared with `capture_popup`, `strip_line` or `review_card` beside it.
  track('phrase_replayed', { surface: 'deck_same_video' })
}

// Story 10.2 (DD-21, AC-88): the same-video card was played during an ad. Poll until the
// ad ends (player back, no ad) and only then open the replica + replay the fragment, so
// we never seek the ad's <video>. Bounded by REPLAY_LATCH_TTL_MS; cancelled if the user
// navigates to a different video, and reset if a different card is played meanwhile.
function deferSameVideoReplay(card: StoredCard) {
  if (cardsPlayAdTimer !== null) {
    clearTimeout(cardsPlayAdTimer)
    cardsPlayAdTimer = null
  }
  cardsPlayAdDeadline = Date.now() + REPLAY_LATCH_TTL_MS
  const attempt = () => {
    cardsPlayAdTimer = null
    if (adapter.getCurrentVideoInfo().videoId !== card.video_id) return // navigated away
    if (Date.now() >= cardsPlayAdDeadline) return // stuck ad — give up quietly
    if (adapter.isAdPlaying() || !adapter.getPlayerRoot()) {
      cardsPlayAdTimer = setTimeout(attempt, PENDING_REPLAY_POLL_MS)
      return
    }
    void openSameVideoReplica(card)
  }
  attempt()
}

async function onCardsPlay(id: string) {
  const card = phrasesStore.cards.find((c) => c.id === id)
  if (!card) return
  if (adapter.getCurrentVideoInfo().videoId === card.video_id) {
    // No `phrase_replayed` here — `openSameVideoReplica` raises `deck_same_video` at the
    // moment the phrase actually starts playing, which both branches below arrive at.
    // Same video. If an ad is showing we must not seek the ad's <video> — defer the
    // replica open + fragment replay until the ad ends (DD-21, AC-88). Otherwise open now.
    if (adapter.isAdPlaying()) {
      deferSameVideoReplay(card)
    } else {
      await openSameVideoReplica(card)
    }
  } else {
    // Cross video: write the one-shot handoff FIRST — awaited, so the record lands
    // before the full-reload navigation tears the page down (DD-17). A failed write
    // still navigates (the old behavior): the video opens at the moment, just without
    // the auto-opened card.
    try {
      await setPendingCardReplay({ cardId: card.id, videoId: card.video_id, setAt: Date.now() })
    } catch (err) {
      console.error('[SayAgain] failed to write the pending card replay', err)
    }
    // No `phrase_replayed` here on purpose — see `armPendingReplay` above, which raises
    // `deck_cross_video` on the destination page once the phrase actually plays.
    adapter.navigateTo(card.video_url, card.timestamp_seconds)
  }
}

function onCardsDelete(id: string) {
  phrasesStore.remove(id).catch(() => {
    uiStore.flash("Couldn't delete — try again.")
    // SRS §4.19 (`error_occurred`). The person pressed delete, the card is still in the deck, and all they
    // are told is "try again" — nothing here can say why, and a code is all that may
    // leave (`Error.message` on this path can carry a card id).
    trackError('delete_failed')
  })
}

// (Account actions — Sign in / Go Pro / Manage subscription / Sign out — live in
// the shared useAccountActions seam above, Story 9.2.)

// Story 6.4 (AC-37): the CardsPanel gear opens the redesign settings window (the MVP
// Sidebar + its own settings view stay available too — Variant A).
function onCardsOpenSettings() {
  settingsWindowOpen.value = true
}

// Settings window language pick (AC-38): apply instantly + persist via the store. This
// also fires the Story 6.3 back-fill watcher, translating any "Set language to
// translate" cards. The window keeps itself open (a settings surface), returning to its
// main view. The code comes from SUPPORTED_LANGUAGES → a valid SupportedLanguageCode.
function onSettingsSelectLanguage(code: string) {
  settingsStore.setNativeLanguage(code)
}

watch(selectedPhrase, (newPhrase, oldPhrase) => {
  // SRS §4.19 — `phrase_selected`, raised HERE because this watcher is where all three
  // capture paths meet: a drag on YouTube's own caption line, a drag on our rolling
  // strip, and a card reopened from the deck. Instrumenting the paths separately would
  // be three chances to disagree.
  //
  // `!newPhrase.preset` is exactly "a human just selected text". A deck replica arrives
  // with a preset (its stored translation and its card id) and is a REPLAY of something
  // saved earlier, possibly on another device — counting it as a selection would inflate
  // the top of the funnel with events that had no selection in them at all. The same
  // predicate already guards the first-capture coach hint a few lines below, for the
  // same reason.
  //
  // The second guard is `reasserted` below, and it is not defensive tidying — it was
  // measured. The native path never clears the browser's text selection after a capture
  // (unlike the strip, which does), so `useSubtitleCapture`'s document-level `mouseup`
  // runs again on the NEXT click anywhere — including the click on Save inside the
  // popup — finds the same highlighted words still inside the caption line, and assigns
  // a brand-new object holding the same phrase. Nothing visible happens: the popup is
  // already open on that phrase. But the watcher fires, and without this guard every
  // native capture that is then saved counts as two selections, so the whole
  // selected → saved funnel would report roughly half the conversion it really has.
  const captureSource = nextCaptureSource
  nextCaptureSource = 'native'
  const reasserted =
    !!newPhrase &&
    !!oldPhrase &&
    !newPhrase.preset &&
    !oldPhrase.preset &&
    oldPhrase.text === newPhrase.text &&
    oldPhrase.timestamp === newPhrase.timestamp
  if (newPhrase && !newPhrase.preset && !reasserted) {
    track('phrase_selected', {
      source: captureSource,
      word_count: wordCount(newPhrase.text),
      // Whether this video's transcript carries a spoken time per WORD (ASR) rather
      // than one time per caption block. It decides whether Play again / Loop can cut
      // to the phrase instead of the whole line, so it is the difference between two
      // quite different products from the person's side.
      has_per_word_timing: transcriptStore.perWord,
      native_language_set: !!settingsStore.nativeLanguage,
    })
  }
  // Story 8.2 robustness: retire the deck-replay latch the moment the user dismisses
  // the card (→ null) or captures a DIFFERENT phrase, so the latch (which re-opens the
  // replica across YouTube's hydration/ad remounts) never fights the user's own
  // actions. Re-opening the SAME replica keeps its own latch (cardId matches).
  if (!newPhrase?.preset || getReplayLatch()?.cardId !== newPhrase.preset.cardId) {
    clearReplayLatch()
  }
  // Any selection change (new capture, Save, Dismiss, Esc) ends a running Loop.
  stopLoop()
  clearReplayError()
  clearSaveFeedback()
  resetTranslation()
  firstRunLanguageOpen.value = false
  // New/cleared selection → this phrase is no longer "saved" (reset the green-check
  // state). A deck replica (Story 8.2) IS the saved card, so it opens already-saved —
  // the popup shows the green check and its own `saved` guard blocks a duplicate save.
  cardSaved.value = !!newPhrase?.preset
  // Once the popup is gone (Save / Dismiss / Esc), stop pinning the video for a
  // strip capture. A new native capture leaves this false (only onStripCapture
  // sets it), so the native path's hover behavior is unchanged.
  if (!newPhrase) stripCaptureOpen.value = false
  if (!newPhrase) return
  // Opening the capture card means the user has learned the select-to-save gesture, so
  // retire the first-capture coach hint right here — not only on the first save (redesign
  // fix). A deck replica is NOT that gesture (the card may have synced from another
  // device), so it leaves the hint alone.
  if (!newPhrase.preset) uiStore.markFirstCaptureHintDone()
  if (newPhrase.preset?.translation) {
    // Story 8.2 (FR29/T-59): a deck replica with a stored translation shows it with NO
    // translate call — even when its stored language differs from the current native
    // language. A replica whose translation is still pending (preset.translation null)
    // falls through to the normal flow below.
    presetTranslation(newPhrase.preset.translation)
  } else if (settingsStore.nativeLanguage) {
    // AC 8: language already set — translate immediately, no window
    translate(newPhrase.text, settingsStore.nativeLanguage as SupportedLanguageCode)
  } else if (!uiStore.firstRunLanguagePrompted) {
    // AC-48: FIRST no-language selection — open the language window INSTEAD of the
    // capture popup (before any translation). Mark it prompted so a later selection
    // (after a skip) goes straight to the popup's "Choose language" chip (AC-66).
    firstRunLanguageOpen.value = true
    uiStore.markFirstRunLanguagePrompted()
  }
  // else (prompted, no language): the popup opens with the "Choose language" chip
  // (captureTranslationState 'no-language') — the user can pick a language via the chip
  // or still Save the card, which stores translation_lang=null (AC-66 / AC-67).
})

// AC-67: back-fill the chosen language onto cards saved before any language was set
// (they show "Set language to translate"). Fires when the effective language changes
// AND on card-count changes (covers the returning-user hydrate order); idempotent — a
// no-op once every card has a language. The background retry then fills the text.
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

// Re-hydrate settings whenever a settings surface is opened (Story 3.7 AC4
// recovery): a registered user who went read-only while offline gets a fresh
// GET /profile on reopen — when the backend is reachable again the controls
// unlock, without a page reload. By design there is no profile poll/timer and no
// navigator.onLine (unreliable); the open gesture is the retry trigger. Covers both
// the MVP Sidebar settings and the Story 6.4 redesign settings window.
watch(
  [() => uiStore.settingsOpen, settingsWindowOpen],
  ([sidebarSettings, windowOpen], [prevSidebar, prevWindow]) => {
    if ((sidebarSettings && !prevSidebar) || (windowOpen && !prevWindow))
      settingsStore.hydrate().catch((err) => console.error('[SayAgain] settings re-hydrate on open failed', err))
  },
)

// Story 6.1: the moment a transcript arrives, drop the no-subtitles settle flag so the
// notice can never linger once we DO have captions (covers a track that loads after the
// settle delay). The `!captured` guard in bannerStatus is the live gate; this just keeps
// the flag honest.
watch(
  () => transcriptStore.captured,
  (captured) => {
    if (captured) noSubsSettled.value = false
  },
)

// DD-20: arm the degraded-notice settle grace + self-heal (see the timer decls above).
function armDegradedWatch() {
  if (adapter.getPlayerRoot()) return // player already present → never degraded
  degradedSettleTimer = setTimeout(() => {
    degradedSettleTimer = null
    if (adapter.getPlayerRoot()) return // player arrived during the grace
    degraded.value = true
    // Self-heal: if a player appears later (slow hydration, ad→content swap), clear
    // the notice and stop polling — it must never persist for the session (AC-85).
    degradedHealTimer = setInterval(() => {
      if (!adapter.getPlayerRoot()) return
      degraded.value = false
      if (degradedHealTimer !== null) {
        clearInterval(degradedHealTimer)
        degradedHealTimer = null
      }
    }, PENDING_REPLAY_POLL_MS)
  }, DEGRADED_SETTLE_MS)
}

onMounted(() => {
  armDegradedWatch()
  // Rolling-subtitles Step 3 (nav-gap fix): this component tree is re-created on
  // every SPA navigation to a new /watch page, so its transcript listener attaches
  // AFTER the player may already have fetched (or cache-served) the new video's
  // timedtext. First reset the store to the current video (drops any stale data,
  // keeps native captions visible until we truly have this video's words), then ask
  // the long-lived MAIN-world sniffer to replay the buffered transcript for it — if
  // the response fired in the mount gap, this repopulates the strip; otherwise the
  // next live request does. force-miss short-circuits the repopulation via the sink.
  const mountVideoId = adapter.getCurrentVideoId()
  transcriptStore.reset(mountVideoId)
  if (mountVideoId) {
    requestBufferedTranscript(mountVideoId)
    // DW-71: ask the sniffer whether this video declares caption tracks at all. Asked
    // HERE, per mount, rather than once per document — YouTube navigates without
    // reloading, so a document-scoped read would answer this video with the previous
    // one's caption list. The answer decides skeleton vs. notice when nothing arrives.
    requestCaptionTracks(mountVideoId)
    // Variant 1: auto-turn-ON captions and select the ASR (auto-generated,
    // original-language) track so the strip always has a transcript without the
    // user clicking CC. Fired ONCE per video here (App.vue re-mounts on SPA nav to
    // a new /watch); the MAIN-world sniffer dedupes per videoId so it never
    // re-enables frame-by-frame and respects a user who later turns CC off.
    requestAutoEnableCaptions(mountVideoId)
  }
  // Story 6.1: arm the no-subtitles settle timer. If, after the delay, still no
  // transcript for this video, surface the notice; a transcript arriving first clears
  // the flag via the watch above (and the live `!captured` guard) so it never shows.
  noSubsTimer = setTimeout(() => {
    if (!transcriptStore.captured) noSubsSettled.value = true
  }, NO_SUBS_SETTLE_MS)
  phrasesStore
    .hydrate()
    .then(() => resolvePendingReplay(mountVideoId))
    .catch((err) => console.error('[SayAgain] failed to hydrate phrases', err))
  // Live sidebar update: background worker writes local:cards when a pending
  // translation resolves → watch fires here → store updates → sidebar re-renders
  // reactively without a reload (AC 3, AC 6). Unwatch in onUnmounted.
  unwatchCards = cardsRepo.watch((cards) => phrasesStore.setCards(cards))
  // Track exhausted-retry cards so the panel can show "Translation failed" + Retry
  // instead of a stuck "Translating…". Prime from storage, then watch for changes
  // (the worker writes local:translation-retry as passes run). Unwatch in onUnmounted.
  getRetryState()
    .then(applyRetryState)
    .catch((err) => console.error('[SayAgain] failed to read translation retry state', err))
  unwatchRetry = watchRetryState(applyRetryState)
  // DD-41 / B4: the one visible sign that a sign-in upload failed and the user's cards
  // are still only on this device. Primed then watched, same shape as the retry map —
  // the worker writes the flag, the footer below reads it. Torn down in onUnmounted.
  isAnyUploadPending()
    .then((pending) => { cardsUploadPending.value = pending })
    .catch((err) => console.error('[SayAgain] failed to read the upload-pending flag', err))
  unwatchUploadPending = watchAnyUploadPending((pending) => { cardsUploadPending.value = pending })
  uiStore.hydrate().catch((err) => console.error('[SayAgain] failed to hydrate UI state', err))
  settingsStore.hydrate().catch((err) => console.error('[SayAgain] failed to hydrate settings', err))
  // Pull the auth session on open (DD-09 "pull on open"). Re-pulls after sign-out
  // (authStore.signOut) and after a session-changed push (below); a fresh sign-in
  // on the auth page is picked up when the user returns and the sidebar re-mounts.
  authStore.refresh().catch((err) => console.error('[SayAgain] failed to pull auth session', err))
  // Listen for the worker's involuntary sign-out push (AC15): re-pull, and on an
  // expired session raise the non-blocking sign-in prompt. Scoped to auth messages
  // only; ignores everything else. Torn down in onUnmounted.
  authMessageListener = (message: unknown, _sender, sendResponse) => {
    const msg = message as AuthMessage | UpgradeMessage
    if (msg?.type === 'auth/session-changed') {
      // Clear the translate-derived connectivity flags on any session change: they only
      // clear on a successful translate otherwise, so an anonymous user who went offline,
      // then signed in and back out, would keep showing a stale "Offline"/"Server problem"
      // until their next successful translate. A session change re-evaluates from fresh attempts.
      translateOffline.value = false
      translateServerProblem.value = false
      // Re-pull auth, THEN consume any one-shot pending-upgrade intent (AC4/AC11):
      // a signed-out Upgrade click opened the auth page; now that the session
      // changed, re-issue the upgrade EXACTLY ONCE — but only if we actually became
      // signed in (a sign-out session-changed must not re-open the Payment Link).
      // consumePendingUpgrade() clears the flag either way (one-shot).
      authStore
        .refresh()
        .then(() => accountActions.consumePendingUpgradeAfterSessionChange())
        .catch((err) => console.error('[SayAgain] auth re-pull failed', err))
      // Re-hydrate settings from the new session (Story 3.7 AC1): on sign-in an
      // open sidebar picks up the cloud settings + subscription without a reload;
      // on an involuntary/expired sign-out it falls back to local (editable again).
      settingsStore.hydrate().catch((err) => console.error('[SayAgain] settings re-hydrate failed', err))
      if (msg.reason === 'expired') authStore.showSignInPrompt()
    }
    // Fire-and-forget push — no meaningful reply, but respond IMMEDIATELY so the
    // worker's broadcast (tabs.sendMessage → awaited Promise.all in
    // broadcastSessionChanged) settles at once. Returning `true` WITHOUT calling
    // sendResponse keeps the message channel open, which can leave that Promise.all
    // pending and — because broadcastSessionChanged is awaited inside performSignOut
    // → runAuthorized → runSync — wedge `syncInFlight=true` permanently on an
    // involuntary sign-out. WXT's listener type still wants `true`.
    sendResponse(undefined)
    return true
  }
  browser.runtime.onMessage.addListener(authMessageListener)
  // Phrase-card dismissal (Story 1.2): Escape clears the selection; a mousedown
  // outside our shadow-root UI dismisses the card (this also stops repeated Saves
  // from piling up duplicate cards). Both are torn down in onUnmounted.
  document.addEventListener('keydown', onEscape)
  document.addEventListener('mousedown', onOutsideClick)
})

onUnmounted(() => {
  document.removeEventListener('keydown', onEscape)
  document.removeEventListener('mousedown', onOutsideClick)
  if (authMessageListener) {
    browser.runtime.onMessage.removeListener(authMessageListener)
    authMessageListener = null
  }
  unwatchCards?.()
  unwatchCards = null
  unwatchRetry?.()
  unwatchRetry = null
  unwatchUploadPending?.()
  unwatchUploadPending = null
  timingSource.disconnect()
  stopCaptionAvailability()
  if (noSubsTimer !== null) {
    clearTimeout(noSubsTimer)
    noSubsTimer = null
  }
  // Stop THIS component's pending-replay poll (a hydration/ad remount unmounts us);
  // the latch itself is left intact so the next mount re-arms and re-opens the replica.
  if (pendingReplayTimer !== null) {
    clearTimeout(pendingReplayTimer)
    pendingReplayTimer = null
  }
  // Story 10.1 (DD-20): tear down the degraded-notice settle grace + self-heal poll.
  if (degradedSettleTimer !== null) {
    clearTimeout(degradedSettleTimer)
    degradedSettleTimer = null
  }
  if (degradedHealTimer !== null) {
    clearInterval(degradedHealTimer)
    degradedHealTimer = null
  }
  // Story 10.2 (DD-21): stop the same-video ad-defer poll.
  if (cardsPlayAdTimer !== null) {
    clearTimeout(cardsPlayAdTimer)
    cardsPlayAdTimer = null
  }
  stopLoop()
  clearReplayError()
  clearSaveFeedback()
  resetTranslation()
})

function clearReplayError() {
  if (replayErrorTimer !== null) {
    clearTimeout(replayErrorTimer)
    replayErrorTimer = null
  }
  replayError.value = false
}

function clearSaveFeedback() {
  if (saveFeedbackTimer !== null) {
    clearTimeout(saveFeedbackTimer)
    saveFeedbackTimer = null
  }
  saveError.value = false
}

// Story 6.1: 'saved' and 'limit' are now PlayerBanner states (driven by bannerSaved /
// phrasesStore.atLimit), so the only transient toast left here is the save FAILURE —
// PlayerBanner has no error state (parity with replayError/flashNotice).
function flashSaveError() {
  clearReplayError()
  clearSaveFeedback()
  saveError.value = true
  saveFeedbackTimer = setTimeout(clearSaveFeedback, FLASH_NOTICE_MS)
}

// Play again on the capture popup: replay the captured phrase ONCE, then leave the video
// paused at its end (the user resumes when they want — redesign #2). A replay drives the
// player through the shared composable, which seeks to the start; if there's no player the
// composable can't help, so surface the same non-blocking replay error as before.
function onPlay() {
  if (!selectedPhrase.value) return
  // replayFragment returns false when the player video is missing → same non-blocking
  // replay error as before (the card stays open so the user can retry).
  if (!replayFragment(selectedPhrase.value.timestamp, fragmentEndSec(selectedPhrase.value.text, selectedPhrase.value.timestamp))) {
    clearSaveFeedback()
    clearReplayError()
    replayError.value = true
    replayErrorTimer = setTimeout(clearReplayError, FLASH_NOTICE_MS)
    return
  }
  // SRS §4.19 (`phrase_replayed`) — a replay from the capture popup, counted only when the audio actually
  // started. A press that found no player is a failure, not a replay, and it already
  // shows the person an error; folding the two together would make the replay count
  // rise whenever the player broke.
  track('phrase_replayed', { surface: 'capture_popup' })
}

let saving = false
// True once THIS captured phrase is saved — the card stays open and its Save icon turns
// into a green check (redesign fix). Reset when the selection changes (watcher below).
const cardSaved = ref(false)

async function onSave() {
  if (!selectedPhrase.value || saving || cardSaved.value) return
  // At the cap: no write. The PlayerBanner 'limit' state (driven by atLimit) already
  // carries the "You've saved 100 cards" notice, and the popup itself shows it too.
  if (phrasesStore.atLimit) return
  // Bind the result to THIS phrase: if the user captures a new phrase during the save
  // `await`, the completing save must not mark the (different) current card as saved.
  const target = selectedPhrase.value
  saving = true
  try {
    // Build snapshot from the current translation state at save time (AC 3 + 4).
    // Never await the in-flight request — save reads whatever is there now.
    const tState = translationState.value
    const snapshot: TranslationSnapshot = {
      translation: tState.status === 'done' ? tState.text : null,
      status: tState.status === 'done' ? 'done' : 'pending',
      lang: settingsStore.nativeLanguage,
    }
    // Store the phrase's spoken END alongside its start (T-66). Review replays the card
    // inside an embedded player with no transcript of its own, so this is the only moment
    // the phrase's real extent is knowable — without it review can only fall back to a
    // fixed span, which plays the whole caption line the phrase sat in.
    const endMs = findSelectionEndMs(transcriptStore.words, target.text, target.timestamp * 1000)
    const phraseEnd = endMs !== undefined && endMs / 1000 > target.timestamp ? endMs / 1000 : null
    await phrasesStore.save(target, adapter.getCurrentVideoInfo(), snapshot, phraseEnd)
    // NO `phrase_saved` here, deliberately (SRS §4.19) — the store raises it, on the line
    // after its own storage write. This container is not unit-tested (A-08), so a count
    // living here would leave the one number the whole feature is judged on with no test
    // beneath it, and every later edit to this function a chance to double it or drop it
    // in silence. The store is also already the single funnel a saved card passes
    // through: the first sign-in's bulk upload never comes this way.
    //
    // The selection moved on during the await → the saved card is gone; don't touch the new
    // card's feedback (it would wrongly show the green check / banner for an unsaved phrase).
    if (selectedPhrase.value !== target) return
    // Success → raise the 'saved' banner. Set BEFORE clearSelection() (which fires the
    // selectedPhrase watcher → clearSaveFeedback); bannerSaved is intentionally outside
    // that reset path, so — unlike the old "Saved." banner — it survives the flush and
    // paints, then PlayerBanner self-dismisses it ~2s later. (Fixes KI-1.)
    bannerSaved.value = true
    // Flash the control-bar Cards button blue for the same ~2s (redesign fix) — a quick
    // "it landed in the deck" confirmation next to the count.
    uiStore.flashCardsSaved()
    // KEEP the card open (redesign fix): instead of closing on save, the Save icon becomes
    // a green check so the user can still Play again / Loop / read the translation. The
    // duplicate-save guard is `cardSaved` (checked above + in the popup's own onSave).
    cardSaved.value = true
  } catch (e) {
    // A limit hit here means atLimit is now true → the PlayerBanner 'limit' state covers
    // it; only a genuine write failure needs the transient error toast.
    if (!(e instanceof CardLimitReachedError)) {
      flashSaveError()
      // SRS §4.19 (`error_occurred`). The person pressed Save on a phrase they wanted and got "Couldn't save
      // — try again." Hitting the card cap is NOT this: that is the product working as
      // designed and has its own notice, so counting it would bury the real failures.
      trackError('save_failed')
    }
  } finally {
    saving = false
  }
}

function onFirstRunLanguageSelect(code: string) {
  // AC-48: save the chosen language, close the window, and translate the captured
  // phrase in it. setNativeLanguage also triggers the AC-67 back-fill watcher above,
  // so any earlier "Set language to translate" cards start translating too. The code
  // comes from SUPPORTED_LANGUAGES, so it is a valid SupportedLanguageCode.
  settingsStore.setNativeLanguage(code)
  firstRunLanguageOpen.value = false
  if (selectedPhrase.value) {
    translate(selectedPhrase.value.text, code as SupportedLanguageCode)
  }
}

function onFirstRunLanguageClose() {
  // AC-48: Close / Esc is NOT a trap — shut the window and keep the captured phrase.
  // The capture popup then reappears with the "Choose language" chip; Save still works.
  firstRunLanguageOpen.value = false
}

function isolateKeys(e: KeyboardEvent) {
  if (isEditableTarget(e.target)) e.stopPropagation()
}

function onEscape(e: KeyboardEvent) {
  if (e.key !== 'Escape') return
  // Story 6.4: Esc closes the settings window (its own modal handler only fires when
  // focus is inside it; after clicking the gear focus is still on the gear).
  if (settingsWindowOpen.value) {
    settingsWindowOpen.value = false
    return
  }
  // Esc closes the first-run language window WITHOUT clearing the selection (AC-48 —
  // not trapped): the popup then returns with the chip. Only when the window is closed
  // does Esc dismiss the capture popup itself.
  if (firstRunLanguageOpen.value) {
    firstRunLanguageOpen.value = false
    return
  }
  clearSelection()
}

function onOutsideClick(e: MouseEvent) {
  if (!selectedPhrase.value) return
  // "Ours" = our main shadow host OR ANY of our teleported player hosts — the capture
  // popup (data-sayagain-popup), the rolling-subtitle strip (data-sayagain-strip), and
  // the strip's "↓ Now" control (data-sayagain-ctrl-host). All are Teleported OUT of
  // say-again-ui into the player, so a click on them would otherwise read as "outside"
  // and dismiss the card the user is interacting with (5.1 review finding #4 — clicking
  // the strip or ↓ Now while a capture card is open must NOT close it). Matching the
  // `data-sayagain-*` prefix covers every current + future player host.
  const isInsideOurUi = e.composedPath().some((el) => {
    const node = el as Element
    return (
      node.tagName?.toLowerCase() === 'say-again-ui' ||
      node.getAttributeNames?.().some((n) => n.startsWith('data-sayagain-')) === true
    )
  })
  if (!isInsideOurUi) clearSelection()
}

// ---- Epic 12 (Stories 12.2 / 12.4): the review session ----------------------------
// The shared review-session seam: the due-count badge and its clock, the card mapped
// into the sheet's shape, open / start / rate, and the player's per-card availability
// verdict. One implementation for both containers (this watch App and DashboardApp) —
// a fix to the review flow reaches both surfaces at once.
// `onOpen` is the ONE difference between them: on the watch page a starting session
// pauses the host page's video, so the learner never hears two soundtracks at once
// (AC-95). It is deliberately NOT resumed afterwards — opening review is a decision to
// stop watching. The dashboard has no video and passes nothing.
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
} = useReviewSession({ phrasesStore, onOpen: () => adapter.pause() })

</script>

<style module>
.overlay {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 0;
}

.degraded {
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

/* Story 5.2: the slide-in Cards panel. Docked to the viewport's right edge, full
   height, off-screen at translateX(100%), sliding to translateX(0) when open.
   position: fixed at body level (inside our say-again-ui host), so it reserves NO
   permanent layout space (DD-14 / UX-DR-02). CAVEAT: because it lives OUTSIDE
   #movie_player, it does NOT render while the player is in native fullscreen (the
   browser only paints descendants of the fullscreened element) — same as the MVP
   sidebar; the Cards BUTTON still works there (its host is injected inside the player).
   Story 5.3 decides whether to keep "no panel in fullscreen" or move the panel into the
   player's layer like the subtitle strip. Above the video and the MVP sidebar
   (z-index 1); YouTube's own menus are higher and still win. */
.cardsSlide {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  z-index: 50;
  /* Column so the child fills the fixed container's height via flex:1 — a robust
     alternative to percentage heights, which are fragile across flex/box-sizing and
     let the panel exceed the viewport (footer pushed off-screen with a long list). */
  display: flex;
  flex-direction: column;
  pointer-events: auto;
}

/* Fill the docked full height exactly (flex:1, no % height), allow internal scroll
   (min-height:0), include padding in the height (border-box), square the outer edge. */
.cardsSlide > * {
  flex: 1;
  min-height: 0;
  box-sizing: border-box;
  border-radius: 0;
}

/* <Transition> classes: the panel slides between off-screen (translateX 100%) and its
   resting position (no transform). `slideActive` is applied during enter AND leave. */
.slideActive {
  transition: transform 0.26s ease;
}

.slideHidden {
  transform: translateX(100%);
}
</style>
