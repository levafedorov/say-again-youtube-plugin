import { defineStore } from 'pinia'
import { ref } from 'vue'
import * as repo from '../lib/storage/ui-state-repository'
import type { UiState } from '../lib/storage/ui-state'
import { CARDS_SAVED_FLASH_MS, FLASH_NOTICE_MS } from '../lib/tuning'

// UI panel state (Story 1.5): sidebar open/closed + "current video only" filter,
// persisted in chrome.storage.local via the repository (DD §4.4/§4.5) so both
// survive the per-/watch Vue re-mount (that survival is what makes the
// current-video filter auto-update on SPA navigation — AC 8). This is NOT the
// Settings store (native_language / hover_to_pause — Story 1.6 / Epic 2).
export const useUiStore = defineStore('ui', () => {
  const sidebarOpen = ref(false)
  const currentVideoOnly = ref(false)
  // Ephemeral settings-view flag: panel-chrome state lifted from Sidebar.vue
  // (like sidebarOpen). Not persisted — no AC requires it.
  const settingsOpen = ref(false)

  // DD-30: whether the cards deck is open — ONE piece of state for BOTH surfaces.
  // Toggled from the watch page by the control-bar Cards button (PlayerCardsControl)
  // and from a no-video page by the right-edge DashboardTab; read by content/App.vue
  // and content/DashboardApp.vue to slide the same presentational CardsPanel in/out.
  // PERSISTED, so it survives a reload and the per-/watch re-mount — and because it is
  // one field, opening it on either surface means it is already open on the other.
  // There is deliberately no per-surface alias: two names for one fact is how the
  // split grows back (§1.1). What stays per-surface is the entry point and the
  // "current video only" filter — what the deck shows, not whether it is showing.
  const deckOpen = ref(false)
  function setDeckOpen(value: boolean) {
    deckOpen.value = value
    persist({ deck_open: deckOpen.value })
  }
  function toggleDeck() {
    deckOpen.value = !deckOpen.value
    persist({ deck_open: deckOpen.value })
  }

  // Story 6.2 (AC-64): the one-time first-capture coach hint. `done` is persisted —
  // once the user saves their first card or dismisses the hint (X), it never shows
  // again on this device. Idempotent: writing true when already true is a harmless
  // fire-and-forget persist, so App.vue's count watcher can call it freely.
  const firstCaptureHintDone = ref(false)
  function markFirstCaptureHintDone() {
    if (firstCaptureHintDone.value) return
    firstCaptureHintDone.value = true
    persist({ first_capture_hint_done: true })
  }

  // Story 6.3 (AC-48 / AC-66): whether the one-time first-run language window has
  // been shown. Persisted so a reload doesn't re-open the window; after it's shown,
  // a no-language selection uses the capture popup's "Choose language" chip instead.
  const firstRunLanguagePrompted = ref(false)
  function markFirstRunLanguagePrompted() {
    if (firstRunLanguagePrompted.value) return
    firstRunLanguagePrompted.value = true
    persist({ first_run_language_prompted: true })
  }

  // Redesign fix: a brief blue flash on the control-bar Cards button right after a save,
  // for exactly as long as the "Saved!" banner shows (they are ONE beat, so they share
  // CARDS_SAVED_FLASH_MS — lib/tuning.ts §8) — a quick confirmation that the card landed
  // in the deck. Ephemeral (not persisted). Re-arming resets the timer.
  const cardsSavedFlash = ref(false)
  let cardsSavedFlashTimer: ReturnType<typeof setTimeout> | null = null
  function flashCardsSaved() {
    if (cardsSavedFlashTimer !== null) clearTimeout(cardsSavedFlashTimer)
    cardsSavedFlash.value = true
    cardsSavedFlashTimer = setTimeout(() => {
      cardsSavedFlash.value = false
      cardsSavedFlashTimer = null
    }, CARDS_SAVED_FLASH_MS)
  }

  // Ephemeral top-of-video flash notice (Story 4.3 review): a transient one-liner
  // rendered by content/App.vue in the same `.degraded` banner as "Limit reached",
  // auto-clearing after FLASH_NOTICE_MS — the SAME beat App.vue's own save-failure and
  // replay-failure toasts use (lib/tuning.ts §8). Lifted into the store so a
  // deeply-nested component (e.g. the SidebarAccount dropdown, where a failed "Manage
  // subscription" click lives) can raise the App.vue banner without drilling an event up
  // through Sidebar. Not persisted.
  const flashNotice = ref<string | null>(null)
  let flashTimer: ReturnType<typeof setTimeout> | null = null
  function flash(message: string) {
    if (flashTimer !== null) clearTimeout(flashTimer)
    flashNotice.value = message
    flashTimer = setTimeout(() => {
      flashNotice.value = null
      flashTimer = null
    }, FLASH_NOTICE_MS)
  }

  // Restore persisted state on mount (AC 1). Re-runs per /watch SPA navigation
  // because the Vue app re-mounts per video.
  async function hydrate() {
    const state = await repo.getState()
    sidebarOpen.value = state.sidebar_open
    currentVideoOnly.value = state.current_video_only
    firstCaptureHintDone.value = state.first_capture_hint_done
    firstRunLanguagePrompted.value = state.first_run_language_prompted
    // `=== true` rather than a plain assignment: if the v6 migration ever failed,
    // wxt swallows the error and hands back the un-migrated record, where deck_open
    // is `undefined`. A second line of defence, so the deck is closed rather than
    // neither open nor closed (DD-30).
    deckOpen.value = state.deck_open === true
    settingsOpen.value = false
  }

  // Persist ONLY the fields that changed (DD-30). The repository reads the stored
  // record and applies the patch, so a surface whose other refs are still at their
  // mount-time defaults can no longer write staleness back over a field it never
  // touched — which under one shared deck_open would close the deck the user just
  // opened in another tab. Fire-and-forget: the toggle flips instantly; the write is
  // non-secret UI chrome (NFR6), so we never block the UI on it.
  function persist(patch: Partial<UiState>) {
    repo
      .patchState(patch)
      .catch((err) => console.error('[SayAgain] failed to persist UI state', err))
  }

  function toggleSidebar() {
    sidebarOpen.value = !sidebarOpen.value
    if (!sidebarOpen.value) settingsOpen.value = false
    persist({ sidebar_open: sidebarOpen.value })
  }

  function toggleSettings() {
    settingsOpen.value = !settingsOpen.value
  }

  function setCurrentVideoOnly(value: boolean) {
    currentVideoOnly.value = value
    persist({ current_video_only: value })
  }

  return {
    sidebarOpen,
    currentVideoOnly,
    settingsOpen,
    deckOpen,
    firstCaptureHintDone,
    firstRunLanguagePrompted,
    cardsSavedFlash,
    flashCardsSaved,
    flashNotice,
    flash,
    hydrate,
    toggleSidebar,
    setCurrentVideoOnly,
    toggleSettings,
    setDeckOpen,
    toggleDeck,
    markFirstCaptureHintDone,
    markFirstRunLanguagePrompted,
  }
})
