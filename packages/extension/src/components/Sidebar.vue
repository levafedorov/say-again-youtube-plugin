<template>
  <!-- Inline inside the shadow host (no teleport — DD-03); a fixed-position
       overlay over YouTube's right column, not a DOM-integrated dock. -->
  <aside :class="[$style.panel, uiStore.sidebarOpen ? $style.open : $style.collapsed]">
    <div :class="$style.header">
      <span v-if="uiStore.sidebarOpen" :class="$style.brand">SayAgain</span>
      <div :class="$style.headerActions">
        <!-- Account control: the sole auth surface (DD-09). Visible expanded or
             collapsed; reads only from authStore (NFR13). -->
        <SidebarAccount />
        <button
          v-if="uiStore.sidebarOpen"
          :class="$style.toggle"
          :aria-label="uiStore.settingsOpen ? 'Back to phrase list' : 'Open settings'"
          @click="uiStore.toggleSettings()"
        >
          {{ uiStore.settingsOpen ? '‹' : '⚙' }}
        </button>
        <button
          :class="$style.toggle"
          :aria-label="uiStore.sidebarOpen ? 'Collapse SayAgain panel' : 'Expand SayAgain panel'"
          @click="uiStore.toggleSidebar()"
        >
          {{ uiStore.sidebarOpen ? '▶' : '◀' }}
        </button>
      </div>
    </div>

    <!-- Settings view: an in-place swap of the body (no teleport — DD-03). -->
    <div v-if="uiStore.sidebarOpen && uiStore.settingsOpen" :class="$style.body">
      <!-- Read-only when a registered user is offline (Story 3.7 AC4). The worker
           reports editable=false when the profile fetch/patch fails (network/503);
           anonymous users are always editable. Non-blocking inline notice, never
           a modal (DD §4.9 / DD-03). -->
      <p
        v-if="settingsStore.signedIn && !settingsStore.editable"
        :class="$style.notice"
      >
        Settings are read-only while offline.
      </p>
      <label :class="$style.setting">
        <span :class="$style.settingLabel">Hover to pause</span>
        <SwitchRoot
          :model-value="settingsStore.hoverToPause"
          @update:model-value="settingsStore.setHoverToPause"
          :disabled="!settingsStore.editable"
          :class="$style.switchRoot"
        >
          <SwitchThumb :class="$style.switchThumb" />
        </SwitchRoot>
      </label>
      <!-- AC 1, 2: searchable language picker; saves immediately via store (AC 2). -->
      <div :class="$style.settingGroup">
        <span :class="$style.settingLabel">Native language</span>
        <LanguagePicker
          :model-value="settingsStore.nativeLanguage"
          :disabled="!settingsStore.editable"
          @update:model-value="settingsStore.setNativeLanguage"
        />
      </div>
    </div>

    <div v-else-if="uiStore.sidebarOpen" :class="$style.body">
      <label :class="$style.filter">
        <input
          type="checkbox"
          :checked="uiStore.currentVideoOnly"
          @change="uiStore.setCurrentVideoOnly(($event.target as HTMLInputElement).checked)"
        />
        Current video only
      </label>

      <!-- Collection status (DD-09 / UX-DR2 / UX-DR3). Read reactively from the
           store getters — computed off the same `cards` ref as visibleCards, so
           the count updates immediately on every save/delete (AC 1, 2, 5). The
           limit notice is persistent: it shows whenever the cap is hit, even
           without a Save attempt.

           Story 4.2: the counter, limit notice, and Upgrade CTA are for anonymous
           and free users only — the whole block is gated on !authStore.isPro (AC15).
           A pro account is unlimited (nothing to count, nothing to upgrade to), so
           AC7's "disappear" is satisfied by this gate flipping when refresh() lands. -->
      <template v-if="!authStore.isPro">
        <p v-if="phrasesStore.atLimit" :class="$style.limitNotice">
          Limit reached ({{ phrasesStore.count }}/{{ FREE_CARD_LIMIT }}). Delete a card to save a new one.
        </p>
        <p v-else :class="$style.counter">{{ phrasesStore.remaining }} of {{ FREE_CARD_LIMIT }} cards remaining</p>

        <!-- Upgrade CTA (AC1/AC2/AC3): visible for anon + free, both under-limit and
             at-limit. Opens the Stripe Payment Link via the worker (signed-out routes
             through auth first). Solid accent button, mirroring .play. -->
        <button :class="$style.upgrade" @click="onUpgrade">Upgrade for unlimited cards</button>

        <!-- Anonymous account nudge (AC8): only when signed out. Reuses the
             already-wired worker open-auth-page call. -->
        <p v-if="!authStore.signedIn" :class="$style.counter">
          <button :class="$style.noticeLink" @click="openAuthPage">Create account / Sign in</button>
          to save your phrases to the cloud.
        </p>

        <!-- Cloud-save-blocked notice (AC6/AC14): the server's 100-card backstop
             rejected a cloud sync while the local count was still under the limit
             (e.g. cross-device). The local card is kept; upgrading unblocks sync. -->
        <p v-if="phrasesStore.cloudLimitReached" :class="$style.limitNotice">
          Cloud save blocked — you've reached the free limit.
          <button :class="$style.noticeLink" @click="onUpgrade">Upgrade to sync</button>
        </p>
      </template>

      <!-- Non-blocking sign-in prompt after an involuntary sign-out (AC15, DD §4.9).
           Never a modal — a dismissible inline notice. -->
      <p v-if="authStore.sessionLostPrompt" :class="$style.notice">
        Your session ended.
        <button :class="$style.noticeLink" @click="openAuthPage">Sign in</button>
        ·
        <button :class="$style.noticeLink" @click="authStore.dismissPrompt()">Dismiss</button>
      </p>

      <!-- Non-blocking messages for sidebar-originated actions (DD §4.9). -->
      <p v-if="navigatingAway" :class="$style.notice">Loading the saved video…</p>
      <p v-else-if="actionError" :class="$style.notice">{{ actionError }}</p>

      <p v-if="visibleCards.length === 0" :class="$style.empty">
        Select a subtitle phrase to save it here.
      </p>

      <ul v-else :class="$style.list">
        <li v-for="card in visibleCards" :key="card.id" :class="$style.card">
          <p :class="$style.phrase">{{ card.phrase_text }}</p>
          <!-- Stored translation (Story 2.2, AC 5, FR14): plain text (NFR15).
               Pending badge disappears automatically when the background worker
               fills the translation (storage.watch in App.vue → store update → re-render). -->
          <p v-if="card.translation" :class="$style.cardTranslation">
            {{ card.translation }}
          </p>
          <!-- Only show the badge when translation_lang is set — null-lang cards
               are skipped by the retry pass (AC 7) so "Translating…" would be
               misleading. Those cards show nothing until Story 2.4 adds the
               first-run language prompt. -->
          <p v-else-if="card.translation_status === 'pending' && card.translation_lang !== null" :class="$style.pendingBadge">
            Translating…
          </p>
          <p :class="$style.title">{{ card.video_title }}</p>
          <div :class="$style.actions">
            <button :class="$style.play" @click="onPlay(card)">▶ Play</button>
            <button
              :class="$style.delete"
              aria-label="Delete phrase"
              @click="onDelete(card)"
            >×</button>
          </div>
        </li>
      </ul>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, ref, onUnmounted } from 'vue'
import { SwitchRoot, SwitchThumb } from 'reka-ui'
import LanguagePicker from './LanguagePicker.vue'
import SidebarAccount from './SidebarAccount.vue'
import type { VideoPlayerAdapter } from '../lib/adapters/video-player-adapter'
import type { StoredCard } from '../lib/storage/card'
import { usePhrasesStore, FREE_CARD_LIMIT } from '../stores/phrases'
import { useUiStore } from '../stores/ui'
import { useSettingsStore } from '../stores/settings'
import { useAuthStore } from '../stores/auth'
import { openAuthPage as requestOpenAuthPage, startUpgrade } from '../lib/messaging/auth-client'
import { setPendingUpgrade } from '../lib/upgrade/pending-upgrade'

const props = defineProps<{ adapter: VideoPlayerAdapter }>()

const phrasesStore = usePhrasesStore()
const uiStore = useUiStore()
const settingsStore = useSettingsStore()
const authStore = useAuthStore()

// Ask the worker to open the auth page (AC1/AC15) — content script has no browser.tabs.
function openAuthPage() {
  requestOpenAuthPage().catch((err) => console.error('[SayAgain] open auth page failed', err))
}

// Start the upgrade flow (AC3/AC4). The worker owns the user id, so it assembles
// the Payment Link and opens the tab; a signed-out click routes through the auth
// page and we record a one-shot pending intent that App.vue re-issues after
// sign-in (AC11). A missing/broken Payment Link surfaces a non-blocking error and
// opens nothing (AC12).
async function onUpgrade() {
  try {
    const res = await startUpgrade()
    if (res.ok) return
    if (res.reason === 'signed-out') {
      setPendingUpgrade()
    } else if (res.reason === 'unavailable') {
      flashError('Upgrade is temporarily unavailable.')
    } else {
      flashError("Couldn't start the upgrade — try again.")
    }
  } catch (err) {
    console.error('[SayAgain] start upgrade failed', err)
    flashError("Couldn't start the upgrade — try again.")
  }
}

// Read once at setup. The Vue app re-mounts per /watch SPA navigation (Story
// 1.1), so this re-reads the new video on each navigation — which is what makes
// the "current video only" filter auto-update without a page reload (AC 8).
const currentVideoId = props.adapter.getCurrentVideoInfo().videoId

const visibleCards = computed(() =>
  uiStore.currentVideoOnly ? phrasesStore.cardsForVideo(currentVideoId) : phrasesStore.byNewest,
)

// Interim non-blocking feedback (mirrors App.vue's replayError discipline:
// a ref + ~3 s auto-hide timer cleared on unmount).
const actionError = ref<string | null>(null)
const navigatingAway = ref(false)
let errorTimer: ReturnType<typeof setTimeout> | null = null
let navTimer: ReturnType<typeof setTimeout> | null = null

function flashError(message: string) {
  if (errorTimer !== null) clearTimeout(errorTimer)
  actionError.value = message
  errorTimer = setTimeout(() => {
    actionError.value = null
    errorTimer = null
  }, 3000)
}

function onPlay(card: StoredCard) {
  if (props.adapter.getCurrentVideoInfo().videoId === card.video_id) {
    // Same video → direct seek of YouTube's own player (≤1 s, ±1 s — AC 4).
    if (!props.adapter.seekTo(card.timestamp_seconds)) {
      flashError("Couldn't replay — player not found.")
    }
  } else {
    // Different video → full page reload (T-10). Paint the brief hint first,
    // then navigate (the reload discards the page, so the hint is short-lived).
    navigatingAway.value = true
    navTimer = setTimeout(() => props.adapter.navigateTo(card.video_url, card.timestamp_seconds), 150)
  }
}

async function onDelete(card: StoredCard) {
  try {
    await phrasesStore.remove(card.id)
  } catch {
    flashError("Couldn't delete — try again.")
  }
}

onUnmounted(() => {
  if (errorTimer !== null) clearTimeout(errorTimer)
  // Drop a pending cross-video navigation so it can't fire after teardown and
  // yank the user to the saved video once they've already navigated elsewhere.
  if (navTimer !== null) clearTimeout(navTimer)
})
</script>

<style module>
.panel {
  position: fixed;
  top: 70px;
  right: 0;
  bottom: 16px;
  display: flex;
  flex-direction: column;
  background: #1a1a1a;
  color: #fff;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  font-size: 14px;
  border-radius: 8px 0 0 8px;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.6);
  pointer-events: auto;
  z-index: 1;
  overflow: hidden;
}

.open {
  width: 320px;
}

.collapsed {
  width: auto;
  bottom: auto;
}

.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid #333;
  flex: 0 0 auto;
}

.brand {
  font-weight: 700;
}

.headerActions {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: auto;
}

.toggle {
  cursor: pointer;
  border: none;
  background: transparent;
  color: #aaa;
  font-size: 14px;
  padding: 2px 6px;
}

.toggle:hover {
  color: #fff;
}

.body {
  display: flex;
  flex-direction: column;
  min-height: 0;
  padding: 8px 12px 12px;
}

.filter {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
  color: #ccc;
  margin-bottom: 8px;
  cursor: pointer;
}

.setting {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  font-size: 14px;
  color: #eee;
  cursor: pointer;
}

.settingLabel {
  flex: 1 1 auto;
}

/* Reka ships unstyled — build the on/off visuals from the data-state attributes
   it exposes on SwitchRoot/SwitchThumb (DD-07, CSS Modules in the shadow root). */
.switchRoot {
  flex: 0 0 auto;
  position: relative;
  width: 40px;
  height: 22px;
  border: none;
  border-radius: 11px;
  background: #444;
  cursor: pointer;
  padding: 0;
  transition: background 0.15s ease;
}

.switchRoot[data-state='checked'] {
  background: #3b82f6;
}

.switchThumb {
  display: block;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #fff;
  transform: translateX(2px);
  transition: transform 0.15s ease;
  will-change: transform;
}

.switchThumb[data-state='checked'] {
  transform: translateX(20px);
}

.settingGroup {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 12px;
}

.notice {
  margin: 0 0 8px;
  font-size: 13px;
  color: #ffd27f;
}

/* Inline actions inside the sign-in prompt notice (AC15) — link-styled buttons. */
.noticeLink {
  cursor: pointer;
  border: none;
  background: transparent;
  color: #6ea8fe;
  font-size: 13px;
  padding: 0 2px;
}

.noticeLink:hover {
  color: #9ec5ff;
  text-decoration: underline;
}

/* Remaining-count status (DD-07): muted/secondary, like .filter/.empty. */
.counter {
  margin: 0 0 8px;
  font-size: 13px;
  color: #aaa;
}

/* Persistent limit-reached notice (DD-09 / UX-DR3): warning tone, echoing the
   existing .notice amber. Non-blocking styled text, never a modal (DD-03). */
.limitNotice {
  margin: 0 0 8px;
  font-size: 13px;
  font-weight: 600;
  color: #ffd27f;
}

/* Upgrade CTA (Story 4.2, DD-09): solid accent button, prominent vs the muted
   status text. Sits under the counter/limit notice for anon + free users. */
.upgrade {
  align-self: flex-start;
  cursor: pointer;
  border: none;
  border-radius: 4px;
  padding: 6px 12px;
  margin: 0 0 8px;
  font-size: 13px;
  font-weight: 600;
  color: #fff;
  background: #3b82f6;
}

.upgrade:hover {
  background: #2f6fe0;
}

.empty {
  margin: 8px 0;
  font-size: 13px;
  color: #aaa;
}

.list {
  list-style: none;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  min-height: 0;
}

.card {
  border-bottom: 1px solid #2a2a2a;
  padding: 10px 0;
}

.phrase {
  margin: 0 0 4px;
  font-weight: 700;
  word-break: break-word;
}

.cardTranslation {
  margin: 0 0 4px;
  font-size: 13px;
  color: #aaa;
  word-break: break-word;
}

/* Pending translation indicator (Story 2.3, UX-DR10): muted italic badge shown
   while the background worker retries POST /translate. Disappears reactively when
   translation_status flips to done (no reload). Plain text only (NFR15). */
.pendingBadge {
  margin: 0 0 4px;
  font-size: 12px;
  color: #888;
  font-style: italic;
}

.title {
  margin: 0 0 8px;
  font-size: 12px;
  color: #999;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.play {
  flex: 1 1 auto;
  cursor: pointer;
  border: none;
  border-radius: 4px;
  padding: 6px 10px;
  font-size: 13px;
  font-weight: 600;
  color: #fff;
  background: #444;
}

.play:hover {
  background: #555;
}

.delete {
  flex: 0 0 auto;
  cursor: pointer;
  border: none;
  background: transparent;
  color: #aaa;
  font-size: 16px;
  padding: 2px 8px;
}

.delete:hover {
  color: #fff;
}
</style>
