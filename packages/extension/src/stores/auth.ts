import { defineStore } from 'pinia'
import { ref } from 'vue'
import { getSessionView, sendSignOut } from '../lib/messaging/auth-client'
import { getProfileView } from '../lib/messaging/profile-client'

// Auth store for the sidebar account surface (Story 3.6 + 3.7). Holds ONLY the
// sanitized session view (signedIn/email/isPro) + the real subscription_status
// and derived cardLimit (Story 3.7, AC1/AC9/AC10) + the involuntary sign-in
// prompt flag — NEVER the tokens (NFR13); the worker owns those and this pulls
// the views via auth/get-session + profile/get.
//
// Note (AC10): cardLimit is populated here to satisfy AC1, but client-side card
// enforcement (phrasesStore.atLimit) deliberately stays on the free
// FREE_CARD_LIMIT constant until Epic 4 provides an upgrade path + the server
// limit_reached (403) backstop — a user cannot become `active` yet, so wiring
// phrasesStore to the derived unlimited value would be inert.
export const useAuthStore = defineStore('auth', () => {
  const signedIn = ref(false)
  const email = ref<string | null>(null)
  const isPro = ref(false)
  const subscriptionStatus = ref<string | null>(null)
  const cardLimit = ref<number | null>(null)
  // Non-blocking sign-in prompt shown after an INVOLUNTARY sign-out (AC15).
  const sessionLostPrompt = ref(false)
  // False until the FIRST refresh() settles (success or failure). Lets the UI show a
  // loader in the account slot instead of flashing "Sign in" → profile on cold load.
  const ready = ref(false)

  // Pull the sanitized views from the worker (on open / after sign-out / after a
  // session-changed push). This is the ONLY way the sidebar learns the session
  // state — it never reads chrome.storage.local directly (NFR13). The profile
  // pull triggers a fresh GET /profile in the worker (refreshing the cache),
  // then get-session reads the fresh cache for a consistent isPro (AC9).
  async function refresh() {
    try {
      const profile = await getProfileView()
      const view = await getSessionView()
      signedIn.value = view.signedIn
      email.value = view.email
      isPro.value = view.isPro
      // Subscription + derived limit come from the profile view (AC1/AC10). Cleared
      // to null when signed out (no cloud profile).
      subscriptionStatus.value = profile.signedIn ? profile.subscription_status : null
      cardLimit.value = profile.signedIn ? profile.card_limit : null
      // A (re)established session clears any lingering session-lost prompt.
      if (view.signedIn) sessionLostPrompt.value = false
    } finally {
      // Whatever happened, the initial resolution is over — stop showing the loader.
      ready.value = true
    }
  }

  // Explicit sign-out (AC4): the worker clears the session + card + profile cache;
  // then re-pull so the header reverts to the signed-out state.
  async function signOut() {
    await sendSignOut()
    await refresh()
  }

  function showSignInPrompt() {
    sessionLostPrompt.value = true
  }

  function dismissPrompt() {
    sessionLostPrompt.value = false
  }

  return {
    signedIn,
    email,
    isPro,
    subscriptionStatus,
    cardLimit,
    sessionLostPrompt,
    ready,
    refresh,
    signOut,
    showSignInPrompt,
    dismissPrompt,
  }
})
