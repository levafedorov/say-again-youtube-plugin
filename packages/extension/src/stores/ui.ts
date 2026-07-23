import { defineStore } from 'pinia'
import { ref } from 'vue'
import * as repo from '../lib/storage/ui-state-repository'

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

  // Open/closed state of the redesign slide-in Cards panel (Story 5.2), toggled by the
  // control-bar Cards button and read by content/App.vue to slide the CardsPanel in/out.
  // PERSISTED (redesign fix) so the deck stays open/closed across the per-/watch re-mount
  // when navigating between videos.
  const cardsPanelOpen = ref(false)
  function setCardsPanelOpen(value: boolean) {
    cardsPanelOpen.value = value
    persist()
  }
  function toggleCardsPanel() {
    cardsPanelOpen.value = !cardsPanelOpen.value
    persist()
  }

  // Story 9.2 (AC-83): the DASHBOARD deck's open/closed state — its own persisted
  // key, independent of cardsPanelOpen (a deck left open on a watch page must not
  // surprise-open over the home feed, and vice versa — DD-19). Toggled by the
  // right-edge DashboardTab; read by DashboardApp to slide the panel in/out.
  const dashboardOpen = ref(false)
  function setDashboardOpen(value: boolean) {
    dashboardOpen.value = value
    persist()
  }
  function toggleDashboard() {
    dashboardOpen.value = !dashboardOpen.value
    persist()
  }

  // Story 6.2 (AC-64): the one-time first-capture coach hint. `done` is persisted —
  // once the user saves their first card or dismisses the hint (X), it never shows
  // again on this device. Idempotent: writing true when already true is a harmless
  // fire-and-forget persist, so App.vue's count watcher can call it freely.
  const firstCaptureHintDone = ref(false)
  function markFirstCaptureHintDone() {
    if (firstCaptureHintDone.value) return
    firstCaptureHintDone.value = true
    persist()
  }

  // Story 6.3 (AC-48 / AC-66): whether the one-time first-run language window has
  // been shown. Persisted so a reload doesn't re-open the window; after it's shown,
  // a no-language selection uses the capture popup's "Choose language" chip instead.
  const firstRunLanguagePrompted = ref(false)
  function markFirstRunLanguagePrompted() {
    if (firstRunLanguagePrompted.value) return
    firstRunLanguagePrompted.value = true
    persist()
  }

  // Redesign fix: a brief blue flash on the control-bar Cards button right after a save,
  // for the same ~2s the "Saved!" banner shows — a quick confirmation that the card
  // landed in the deck. Ephemeral (not persisted). Re-arming resets the timer.
  const cardsSavedFlash = ref(false)
  let cardsSavedFlashTimer: ReturnType<typeof setTimeout> | null = null
  function flashCardsSaved() {
    if (cardsSavedFlashTimer !== null) clearTimeout(cardsSavedFlashTimer)
    cardsSavedFlash.value = true
    cardsSavedFlashTimer = setTimeout(() => {
      cardsSavedFlash.value = false
      cardsSavedFlashTimer = null
    }, 2000)
  }

  // Ephemeral top-of-video flash notice (Story 4.3 review): a transient one-liner
  // rendered by content/App.vue in the same `.degraded` banner as "Limit reached",
  // auto-clearing after 3s (mirrors App.vue's flashSaveFeedback timer). Lifted into
  // the store so a deeply-nested component (e.g. the SidebarAccount dropdown, where
  // a failed "Manage subscription" click lives) can raise the App.vue banner without
  // drilling an event up through Sidebar. Not persisted.
  const flashNotice = ref<string | null>(null)
  let flashTimer: ReturnType<typeof setTimeout> | null = null
  function flash(message: string) {
    if (flashTimer !== null) clearTimeout(flashTimer)
    flashNotice.value = message
    flashTimer = setTimeout(() => {
      flashNotice.value = null
      flashTimer = null
    }, 3000)
  }

  // Restore persisted state on mount (AC 1). Re-runs per /watch SPA navigation
  // because the Vue app re-mounts per video.
  async function hydrate() {
    const state = await repo.getState()
    sidebarOpen.value = state.sidebar_open
    currentVideoOnly.value = state.current_video_only
    firstCaptureHintDone.value = state.first_capture_hint_done
    firstRunLanguagePrompted.value = state.first_run_language_prompted
    cardsPanelOpen.value = state.cards_panel_open // persist the deck across nav
    dashboardOpen.value = state.dashboard_open // persist the dashboard deck too (9.2)
    settingsOpen.value = false
  }

  // Persist the full record (last-write-wins of one small record). Fire-and-forget
  // — the toggle flips instantly; the write is non-secret UI chrome (NFR6), so we
  // never block the UI on it.
  function persist() {
    repo
      .setState({
        sidebar_open: sidebarOpen.value,
        current_video_only: currentVideoOnly.value,
        first_capture_hint_done: firstCaptureHintDone.value,
        first_run_language_prompted: firstRunLanguagePrompted.value,
        cards_panel_open: cardsPanelOpen.value,
        dashboard_open: dashboardOpen.value,
      })
      .catch((err) => console.error('[SayAgain] failed to persist UI state', err))
  }

  function toggleSidebar() {
    sidebarOpen.value = !sidebarOpen.value
    if (!sidebarOpen.value) settingsOpen.value = false
    persist()
  }

  function toggleSettings() {
    settingsOpen.value = !settingsOpen.value
  }

  function setCurrentVideoOnly(value: boolean) {
    currentVideoOnly.value = value
    persist()
  }

  return {
    sidebarOpen,
    currentVideoOnly,
    settingsOpen,
    cardsPanelOpen,
    dashboardOpen,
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
    setCardsPanelOpen,
    toggleCardsPanel,
    setDashboardOpen,
    toggleDashboard,
    markFirstCaptureHintDone,
    markFirstRunLanguagePrompted,
  }
})
