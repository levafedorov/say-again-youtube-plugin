import { type Ref } from 'vue'
import { startUpgrade, manageSubscription, openAuthPage } from '../messaging/auth-client'
import { consumePendingUpgrade, setPendingUpgrade } from '../upgrade/pending-upgrade'
import { useForegroundRefresh } from '../profile/use-foreground-refresh'
import { useUpgradeActivationPoll } from '../profile/use-upgrade-activation-poll'
import type { useAuthStore } from '../../stores/auth'
import type { useUiStore } from '../../stores/ui'

// The ONE implementation of the CardsPanel account actions (Story 9.2 extraction):
// Sign in / Go Pro / Manage subscription / Sign out, plus the post-upgrade
// activation poll and the foreground profile re-pull that belong to them. Both
// containers — the watch App and the DashboardApp — consume this seam, so the two
// surfaces cannot drift (single enforcement boundary; the flows and failure copy
// stay identical, AC on Story 9.2). Behavior is lifted verbatim from the watch
// App.vue (Stories 4.2/4.3/5.3); only the host container changed.
export function useAccountActions(deps: {
  authStore: ReturnType<typeof useAuthStore>
  uiStore: ReturnType<typeof useUiStore>
}): {
  /** True while a post-upgrade activation poll is confirming the plan. */
  activating: Ref<boolean>
  openAuth: () => void
  upgrade: () => Promise<void>
  manageSubscription: () => Promise<void>
  signOut: () => void
  /**
   * Call from the auth/session-changed listener AFTER authStore.refresh()
   * resolves: consumes the one-shot pending-upgrade intent (a signed-out Go Pro
   * click that routed through sign-in) and re-issues the upgrade exactly once —
   * only if the session actually became signed-in (Story 4.2 AC4/AC11).
   */
  consumePendingUpgradeAfterSessionChange: () => void
} {
  const { authStore, uiStore } = deps

  // Post-upgrade activation poll (Story 4.2): after the checkout tab opens, watch
  // for the webhook to flip the profile to active.
  const { activating, arm, poke } = useUpgradeActivationPoll({
    refresh: () => authStore.refresh(),
    isActive: () => authStore.isPro,
  })

  // Re-pull the profile when the user returns to this tab (Story 4.2, AC16) —
  // the "paid in the Stripe tab, came back" moment. While an activation poll is
  // running, poke it instead (one immediate re-pull, no double-up).
  useForegroundRefresh(() => {
    if (activating.value) {
      poke()
      return
    }
    authStore.refresh().catch((err) => console.error('[SayAgain] foreground profile re-pull failed', err))
  })

  function openAuth() {
    openAuthPage().catch((err) => console.error('[SayAgain] open auth page failed', err))
  }

  async function upgrade() {
    try {
      const res = await startUpgrade()
      if (res.ok) {
        // Checkout tab opened — start watching for the webhook to activate the account.
        arm()
        return
      }
      if (res.reason === 'signed-out') setPendingUpgrade()
      else if (res.reason === 'unavailable') uiStore.flash('Upgrade is temporarily unavailable.')
      else uiStore.flash("Couldn't start the upgrade — try again.")
    } catch (err) {
      console.error('[SayAgain] start upgrade failed', err)
      uiStore.flash("Couldn't start the upgrade — try again.")
    }
  }

  // Pro-only: open the Stripe Customer Portal. On failure surface a non-blocking
  // notice — never leave the click silently dead (Story 4.3 copy, shared verbatim).
  async function manageSubscriptionAction() {
    try {
      const res = await manageSubscription()
      if (res.ok) return // the portal tab opened — nothing to show inline.
      console.error('[SayAgain] manage subscription did not open a tab:', res.reason)
      uiStore.flash(
        res.reason === 'unavailable'
          ? 'Subscription management is temporarily unavailable — try again in a moment.'
          : "Couldn't open subscription management — try again.",
      )
    } catch (err) {
      console.error('[SayAgain] manage subscription failed', err)
      uiStore.flash("Couldn't open subscription management — try again.")
    }
  }

  function signOut() {
    // Promise.resolve tolerates a void- or promise-returning signOut without an
    // unhandled rejection (Story 5.3).
    Promise.resolve(authStore.signOut()).catch((err) => console.error('[SayAgain] sign out failed', err))
  }

  function consumePendingUpgradeAfterSessionChange() {
    if (consumePendingUpgrade() && authStore.signedIn) {
      startUpgrade()
        .then((res) => {
          if (res.ok) arm() // checkout tab opened → watch for activation
        })
        .catch((err) => console.error('[SayAgain] pending upgrade re-issue failed', err))
    }
  }

  return {
    activating,
    openAuth,
    upgrade,
    manageSubscription: manageSubscriptionAction,
    signOut,
    consumePendingUpgradeAfterSessionChange,
  }
}
