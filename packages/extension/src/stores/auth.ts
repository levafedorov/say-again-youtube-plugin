import { defineStore } from 'pinia'
import { ref } from 'vue'
import { getSessionView, sendSignOut } from '../lib/messaging/auth-client'

// Minimal auth store for the sidebar account surface (Story 3.6). Holds ONLY the
// sanitized session view (signedIn/email/isPro) + the involuntary sign-in prompt
// flag — NEVER the tokens (NFR13); the worker owns those and this pulls the view
// via auth/get-session. Deliberately minimal: Story 3.7 EXTENDS this with the
// real subscription_status + derived card limit + settings from GET /profile
// (mirroring how Story 3.5's profiles-repository was built to be extended).
export const useAuthStore = defineStore('auth', () => {
  const signedIn = ref(false)
  const email = ref<string | null>(null)
  const isPro = ref(false)
  // Non-blocking sign-in prompt shown after an INVOLUNTARY sign-out (AC15).
  const sessionLostPrompt = ref(false)

  // Pull the sanitized session view from the worker (on open / after sign-out /
  // after a session-changed push). This is the ONLY way the sidebar learns the
  // session state — it never reads chrome.storage.local directly (NFR13).
  async function refresh() {
    const view = await getSessionView()
    signedIn.value = view.signedIn
    email.value = view.email
    isPro.value = view.isPro
    // A (re)established session clears any lingering session-lost prompt.
    if (view.signedIn) sessionLostPrompt.value = false
  }

  // Explicit sign-out (AC4): the worker clears the session + card cache; then
  // re-pull so the header reverts to the signed-out state.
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

  return { signedIn, email, isPro, sessionLostPrompt, refresh, signOut, showSignInPrompt, dismissPrompt }
})
