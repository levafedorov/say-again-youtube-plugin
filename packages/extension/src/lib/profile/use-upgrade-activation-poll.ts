import { onScopeDispose, ref, type Ref } from 'vue'
import { UPGRADE_POLL_INTERVAL_MS, UPGRADE_POLL_TIMEOUT_MS } from '../tuning'

// ─────────────────────────────────────────────────────────────────────────────
// Bounded post-upgrade activation poll (Story 4.3 — resolves the T-48 stub called
// out in use-foreground-refresh's architecture note).
//
// An upgrade activates OUT OF BAND: the user pays in a separate Stripe tab and the
// 4.1 webhook writes subscription_status=active seconds-to-tens-of-seconds later,
// with NO push back to the extension. The single foreground re-pull
// (use-foreground-refresh) races that webhook and usually LOSES — it pulls while the
// profile is still `free`, then never pulls again, so a user who just paid stays
// stuck on Free until they manually reopen the panel.
//
// This composable closes that gap: when the user STARTS the upgrade (the Stripe
// checkout tab just opened) the caller `arm()`s the poll, which re-pulls the profile
// every UPGRADE_POLL_INTERVAL_MS until either the account reads active (done) or the
// UPGRADE_POLL_TIMEOUT_MS budget runs out (give up quietly — the foreground re-pull
// still covers a very late webhook, and the user can reopen the panel; both intervals
// are tuned in lib/tuning.ts §9). `activating` drives a transient
// "Checking your subscription…" notice while the poll runs. It says CHECKING because
// arming the poll only proves the checkout tab OPENED — the user may close it without
// paying and still watch the notice for the whole budget.
//
// `poke()` is the foreground hook: coming back to the tab runs an immediate re-pull
// instead of waiting for the next interval — hidden tabs throttle timers to ~1/min,
// so the return-to-tab event is the snappy path to reflect Pro right away.
// ─────────────────────────────────────────────────────────────────────────────

export interface UpgradeActivationPoll {
  /** True while the poll is running — drives the "Checking your subscription…" notice. */
  activating: Ref<boolean>
  /** Start (or extend) the poll — call when a Go Pro checkout has opened. */
  arm: () => void
  /** Run an immediate re-pull if mid-activation (call on foreground return). */
  poke: () => void
}

export function useUpgradeActivationPoll(opts: {
  refresh: () => Promise<void>
  isActive: () => boolean
}): UpgradeActivationPoll {
  const activating = ref(false)
  let deadline = 0
  let timer: ReturnType<typeof setTimeout> | null = null

  function clearTimer() {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  function stop() {
    activating.value = false
    clearTimer()
  }

  async function tick() {
    timer = null
    if (!activating.value) return
    // A transient failure (worker unreachable / 503) must not end the poll — the
    // webhook may still be pending. Swallow and let the budget decide when to give up.
    try {
      await opts.refresh()
    } catch {
      /* keep polling */
    }
    if (!activating.value) return // stopped/disposed while the refresh was in flight
    if (opts.isActive()) {
      stop()
      return
    }
    if (Date.now() >= deadline) {
      stop()
      return
    }
    timer = setTimeout(tick, UPGRADE_POLL_INTERVAL_MS)
  }

  function arm() {
    if (opts.isActive()) return // already Pro — nothing to wait for
    deadline = Date.now() + UPGRADE_POLL_TIMEOUT_MS // (re-arming extends the budget)
    if (activating.value) return // a poll is already running
    activating.value = true
    // First re-pull after one interval: an immediate pull right as checkout opens is
    // pointless (the webhook has not fired yet). The foreground return `poke()`s sooner.
    timer = setTimeout(tick, UPGRADE_POLL_INTERVAL_MS)
  }

  function poke() {
    if (!activating.value) return
    clearTimer()
    void tick()
  }

  onScopeDispose(stop)
  return { activating, arm, poke }
}
