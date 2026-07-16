<template>
  <div class="upgrade-page-wrap">
    <UpgradePage
      :user-state="userState"
      @get-pro="onGetPro"
      @manage-subscription="onManage"
      @sign-in-and-upgrade="onSignInAndUpgrade"
      @back="closeTab"
    />
  </div>
</template>

<script setup lang="ts">
// Story 6.5: the upgrade experience as a standalone full page in the redesign style.
// PRESENTATION ONLY — the three-state CTA reuses the EXISTING Epic 4 flows verbatim
// (startUpgrade → the Stripe Payment Link; manageSubscription → the Customer Portal;
// signInAndUpgrade → the auth page). No new billing logic. The account state comes
// from the same authStore the sidebar uses (signedIn + isPro), refreshed on open.
//
// NOTE (flagged): this page is BUILT + wired, but the existing "Go Pro"/"Upgrade"
// actions across the app still open the Payment Link DIRECTLY (Epic 4 flow unchanged).
// Routing those actions through THIS page is a small follow-up (needs a worker
// "open upgrade page" tab message + updating the billing e2e) — deliberately left out
// of 6.5 to keep Epic 4 untouched.
import { computed, onMounted } from 'vue'
import { useAuthStore } from '../../stores/auth'
import { startUpgrade, manageSubscription, openAuthPage } from '../../lib/messaging/auth-client'
import UpgradePage, { type UpgradeUserState } from '../../components/redesign/UpgradePage.vue'

const authStore = useAuthStore()

onMounted(() => {
  authStore.refresh().catch((err) => console.error('[SayAgain] upgrade profile pull failed', err))
})

// guest (not signed in) → free (signed in, not Pro) → pro (active subscription).
const userState = computed<UpgradeUserState>(() =>
  !authStore.signedIn ? 'guest' : authStore.isPro ? 'pro' : 'free',
)

function onGetPro() {
  // The worker owns the user id, so it assembles + opens the Payment Link tab.
  startUpgrade().catch((err) => console.error('[SayAgain] start upgrade failed', err))
}

function onManage() {
  // The worker POSTs /billing/portal and opens the one-time Customer Portal URL.
  manageSubscription().catch((err) => console.error('[SayAgain] manage subscription failed', err))
}

function onSignInAndUpgrade() {
  // A guest must sign in first; the worker opens the auth page. (The one-shot
  // pending-upgrade continuation is content-script-scoped and does not chain from
  // this separate tab, so the user re-clicks Get Pro once signed in.)
  openAuthPage().catch((err) => console.error('[SayAgain] open auth page failed', err))
}

function closeTab() {
  window.close()
}
</script>

<style scoped>
.upgrade-page-wrap {
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding: 40px 16px;
  min-height: 100vh;
  background: #0a0a0a;
}
</style>
