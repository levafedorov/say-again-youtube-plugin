<template>
  <!-- Wrapper is pointer-events: none so clicks pass through to YouTube -->
  <div :class="$style.overlay" @keydown="isolateKeys" @keyup="isolateKeys">
    <!-- Phrase-card feedback stays inline (not in the sidebar): it must work
         when the sidebar is collapsed, since the card is used independently of
         the panel. The sidebar (Story 1.5) carries its own messages for its own
         actions (DD §4.9). -->
    <p v-if="degraded" :class="$style.degraded">Subtitles not detected.</p>
    <p v-else-if="replayError" :class="$style.degraded">Couldn't replay — player not found.</p>
    <p v-else-if="saved" :class="$style.degraded">Saved.</p>
    <p v-else-if="saveError" :class="$style.degraded">Couldn't save — try again.</p>
    <p v-else-if="limitReached" :class="$style.degraded">Limit reached — delete a card to save more.</p>
    <!-- Ephemeral store-driven notice (Story 4.3 review): raised by nested panel
         actions (e.g. a failed "Manage subscription" click) via uiStore.flash().
         Same transient banner as the save/limit feedback; self-clears after 3s. -->
    <p v-else-if="uiStore.flashNotice" :class="$style.degraded">{{ uiStore.flashNotice }}</p>
    <!-- AC 3: card is built and shown (phrase visible); translation stays idle until
         language is chosen. AC 9: no Teleport / Reka portal — inline in shadow host. -->
    <PhraseCard
      v-if="selectedPhrase"
      :phrase="selectedPhrase.text"
      :x="selectedPhrase.x"
      :y="selectedPhrase.y"
      :translation-state="translationState"
      @play="onPlay"
      @save="onSave"
      @dismiss="clearSelection"
    />
    <!-- AC 3/4/7: first-run prompt when no native language is set; card stays
         visible alongside the prompt so the user can see the captured phrase. -->
    <FirstRunLanguagePrompt
      v-if="showFirstRun && selectedPhrase"
      @confirm="onFirstRunConfirm"
      @dismiss="onFirstRunDismiss"
    />
    <Sidebar :adapter="adapter" />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue'
import type { SupportedLanguageCode } from '@say-again/shared'
import { isEditableTarget } from '../../lib/keyboard/is-editable-target'
import PhraseCard from '../../components/PhraseCard.vue'
import FirstRunLanguagePrompt from '../../components/FirstRunLanguagePrompt.vue'
import Sidebar from '../../components/Sidebar.vue'
import { YouTubePlayerAdapter } from '../../lib/adapters/youtube-player-adapter'
import { createMainWorldBodyTimingSource } from '../../lib/capture/transcript-source-mainworld-body'
import { useSubtitleCapture } from '../../lib/capture/use-subtitle-capture'
import { useHoverToPause } from '../../lib/capture/use-hover-to-pause'
import { usePhrasesStore, CardLimitReachedError } from '../../stores/phrases'
import * as cardsRepo from '../../lib/storage/cards-repository'
import { useUiStore } from '../../stores/ui'
import { useSettingsStore } from '../../stores/settings'
import { useAuthStore } from '../../stores/auth'
import { useTranslation } from '../../lib/translation/use-translation'
import type { TranslationSnapshot } from '../../lib/storage/card'
import type { AuthMessage } from '../../lib/messaging/auth-message'
import type { UpgradeMessage } from '../../lib/messaging/upgrade-message'
import { startUpgrade } from '../../lib/messaging/auth-client'
import { consumePendingUpgrade } from '../../lib/upgrade/pending-upgrade'
import { useForegroundRefresh } from '../../lib/profile/use-foreground-refresh'

const degraded = ref(false)
const showFirstRun = ref(false)
const replayError = ref(false)
let replayErrorTimer: ReturnType<typeof setTimeout> | null = null
const saved = ref(false)
const saveError = ref(false)
const limitReached = ref(false)
let saveFeedbackTimer: ReturnType<typeof setTimeout> | null = null
let unwatchCards: (() => void) | null = null
const adapter = new YouTubePlayerAdapter()
const phrasesStore = usePhrasesStore()
const uiStore = useUiStore()
const settingsStore = useSettingsStore()
const authStore = useAuthStore()
const { translationState, translate, resetTranslation } = useTranslation()
// Worker→content push listener (AC15): the only push in the otherwise-pull model.
let authMessageListener: Parameters<typeof browser.runtime.onMessage.addListener>[0] | null = null
// PROTOTYPE: json3 transcript via main-world sniffer (raw response body).
const timingSource = createMainWorldBodyTimingSource()

const { selectedPhrase, clearSelection } = useSubtitleCapture(adapter, timingSource)

// Only the first-run prompt counts as an interaction overlay (AC 7): mirrors its
// v-if (showFirstRun && selectedPhrase). Settings picker does NOT pause the video
// by itself — normal hover-out behavior applies when the cursor leaves the subtitle.
const interactionOpen = computed(() => showFirstRun.value && !!selectedPhrase.value)
useHoverToPause(adapter, () => settingsStore.hoverToPause, () => interactionOpen.value)

// Re-pull the profile when the user returns to this tab (Story 4.2, AC16): after
// paying in the Stripe tab, switching back to YouTube reflects pro without a manual
// reload. The trigger lives entirely in the composable (the single seam) — see its
// architecture note; this call only says WHAT to do on foreground. refresh()
// short-circuits for a signed-out user, so this is a cheap no-op when anonymous.
useForegroundRefresh(() => {
  authStore.refresh().catch((err) => console.error('[SayAgain] foreground profile re-pull failed', err))
})

watch(selectedPhrase, (newPhrase) => {
  clearReplayError()
  clearSaveFeedback()
  resetTranslation()
  showFirstRun.value = false
  if (!newPhrase) return
  if (settingsStore.nativeLanguage) {
    // AC 8: language already set — translate immediately, no prompt
    translate(newPhrase.text, settingsStore.nativeLanguage as SupportedLanguageCode)
  } else {
    // AC 3: language not set — show first-run prompt; card is built, no request yet
    showFirstRun.value = true
  }
})

// Re-hydrate settings whenever the settings panel is opened (Story 3.7 AC4
// recovery): a registered user who went read-only while offline gets a fresh
// GET /profile on reopen — when the backend is reachable again the controls
// unlock, without a page reload. By design there is no profile poll/timer and no
// navigator.onLine (unreliable); the panel-open gesture is the retry trigger.
watch(
  () => uiStore.settingsOpen,
  (open) => {
    if (open) settingsStore.hydrate().catch((err) => console.error('[SayAgain] settings re-hydrate on open failed', err))
  },
)

onMounted(() => {
  if (!adapter.getPlayerRoot()) {
    degraded.value = true
  }
  phrasesStore.hydrate().catch((err) => console.error('[SayAgain] failed to hydrate phrases', err))
  // Live sidebar update: background worker writes local:cards when a pending
  // translation resolves → watch fires here → store updates → sidebar re-renders
  // reactively without a reload (AC 3, AC 6). Unwatch in onUnmounted.
  unwatchCards = cardsRepo.watch((cards) => phrasesStore.setCards(cards))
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
      // Re-pull auth, THEN consume any one-shot pending-upgrade intent (AC4/AC11):
      // a signed-out Upgrade click opened the auth page; now that the session
      // changed, re-issue the upgrade EXACTLY ONCE — but only if we actually became
      // signed in (a sign-out session-changed must not re-open the Payment Link).
      // consumePendingUpgrade() clears the flag either way (one-shot).
      authStore
        .refresh()
        .then(() => {
          if (consumePendingUpgrade() && authStore.signedIn) {
            startUpgrade().catch((err) => console.error('[SayAgain] pending upgrade re-issue failed', err))
          }
        })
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
  timingSource.disconnect()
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
  saved.value = false
  saveError.value = false
  limitReached.value = false
}

function flashSaveFeedback(target: 'saved' | 'error' | 'limit') {
  clearReplayError()
  clearSaveFeedback()
  if (target === 'saved') saved.value = true
  else if (target === 'limit') limitReached.value = true
  else saveError.value = true
  saveFeedbackTimer = setTimeout(clearSaveFeedback, 3000)
}

function onPlay() {
  if (!selectedPhrase.value) return
  const ok = adapter.seekTo(selectedPhrase.value.timestamp)
  if (!ok) {
    clearSaveFeedback()
    clearReplayError()
    replayError.value = true
    replayErrorTimer = setTimeout(clearReplayError, 3000)
  }
}

let saving = false

async function onSave() {
  if (!selectedPhrase.value || saving) return
  if (phrasesStore.atLimit) {
    flashSaveFeedback('limit')
    return
  }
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
    await phrasesStore.save(selectedPhrase.value, adapter.getCurrentVideoInfo(), snapshot)
    flashSaveFeedback('saved')
    // Close the phrase-card popover once the card is persisted — including the
    // `pending` (translation-unavailable) path, which is still a successful save.
    // Without this the popover stays open and Save can be hit repeatedly, piling
    // up duplicate cards. The saved translation still surfaces live in the sidebar.
    clearSelection()
  } catch (e) {
    if (e instanceof CardLimitReachedError) flashSaveFeedback('limit')
    else flashSaveFeedback('error')
  } finally {
    saving = false
  }
}

function onFirstRunConfirm(code: SupportedLanguageCode) {
  // AC 4: save language, close prompt, fire translation with freshly chosen code
  settingsStore.setNativeLanguage(code)
  showFirstRun.value = false
  if (selectedPhrase.value) {
    translate(selectedPhrase.value.text, code)
  }
}

function onFirstRunDismiss() {
  // AC 7: close prompt; card stays (user can still Save → pending, or Dismiss)
  showFirstRun.value = false
}

function isolateKeys(e: KeyboardEvent) {
  if (isEditableTarget(e.target)) e.stopPropagation()
}

function onEscape(e: KeyboardEvent) {
  if (e.key === 'Escape') clearSelection()
}

function onOutsideClick(e: MouseEvent) {
  if (!selectedPhrase.value) return
  const isInsideOurUi = e.composedPath().some(
    (el) => (el as Element).tagName?.toLowerCase() === 'say-again-ui',
  )
  if (!isInsideOurUi) clearSelection()
}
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
</style>
