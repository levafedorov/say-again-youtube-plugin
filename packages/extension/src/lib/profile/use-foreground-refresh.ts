import { onMounted, onUnmounted } from 'vue'
import { PROFILE_REFRESH_COALESCE_MS } from '../tuning'

// ─────────────────────────────────────────────────────────────────────────────
// THE single seam for "re-pull the profile when the user returns to this tab"
// (Story 4.2, AC16). Keep the trigger mechanism isolated HERE.
//
// Why this exists: an upgrade activates OUT OF BAND — the user pays in a separate
// Stripe tab and 4.1's webhook writes subscription_status=active seconds-to-minutes
// later — and there is deliberately NO webhook→extension push (out of scope, T-48).
// So the sidebar learns the new state by re-pulling GET /profile on the next
// natural "came back to the tab" moment.
//
// ARCHITECTURE NOTE (this is expected to change): today the trigger is two DOM
// events — the tab becoming visible again (`visibilitychange`) and the window
// regaining focus (`focus`, which also covers two side-by-side windows that
// `visibilitychange` alone misses). A later story (4.3) may swap this for a bounded
// post-upgrade poll or a real push channel. When it does, change ONLY this file:
// callers pass just the "what to do" callback and never learn how the trigger
// fires, so the swap never ripples into App.vue or the stores. Do not scatter
// visibility/focus/poll logic across components — it lives here, once.
// ─────────────────────────────────────────────────────────────────────────────

// A tab returning to the foreground can fire BOTH `visibilitychange('visible')` and
// window `focus` in quick succession; they are coalesced so a single return triggers a
// single onForeground call (one GET /profile, not two). How wide that window is, is
// tuned in lib/tuning.ts (§9).

export function useForegroundRefresh(onForeground: () => void): void {
  let cooling = false
  let timer: ReturnType<typeof setTimeout> | null = null

  function fire() {
    if (cooling) return
    cooling = true
    timer = setTimeout(() => {
      cooling = false
      timer = null
    }, PROFILE_REFRESH_COALESCE_MS)
    onForeground()
  }

  function onVisibility() {
    // Only the hidden→visible transition matters; ignore the tab going hidden.
    if (document.visibilityState === 'visible') fire()
  }

  onMounted(() => {
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', fire)
  })

  onUnmounted(() => {
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('focus', fire)
    if (timer !== null) clearTimeout(timer)
  })
}
