<template>
  <div class="auth-page-wrap">
    <AuthPage
      :state="state"
      :success-variant="successVariant"
      :error="error"
      :busy="submitting"
      :can-submit="canSubmit"
      v-model:email="email"
      v-model:password="password"
      v-model:confirm-password="confirmPassword"
      v-model:new-password="newPassword"
      v-model:repeat-password="repeatPassword"
      v-model:code="code"
      @google="handleGoogle"
      @sign-in="handleSignIn"
      @sign-up="handleSignUp"
      @confirm-code="handleConfirmEmail"
      @resend-code="handleResend"
      @send-reset-code="handleRequestReset"
      @save-password="handlePasswordUpdate"
      @navigate="onNavigate"
      @back="onBack"
      @back-to-video="closeTab"
    />
  </div>
</template>

<script setup lang="ts">
// Story 6.5: the auth page is re-skinned with the redesign AuthPage component. The
// Epic 3 LOGIC is untouched — the exact same callBackend + forwardSession +
// auth-flow / oauth-flow handlers from the MVP page, only the presentation changed.
// AuthPage owns the field values via v-model (this component holds the refs); it
// renders the states and emits the actions we wire below.
import { computed, ref } from 'vue'
import { BACKEND_URL } from '../../lib/config'
import type { AuthSession, ApiError } from '@say-again/shared'
import type { AuthMessage, AuthMessageResponse } from '../../lib/messaging/auth-message'
import {
  mapApiError,
  canSubmitSignIn,
  canSubmitSignUp,
  canSubmitCode,
  canSubmitResetEmail,
  canSubmitPasswordUpdate,
} from './auth-flow'
import { parseOAuthCallback, OAuthError } from './oauth-flow'
import AuthPage, { type AuthState, type SuccessVariant } from '../../components/redesign/AuthPage.vue'

const state = ref<AuthState>('signin')
const successVariant = ref<SuccessVariant>('signin')

// Field values (owned here, bound into AuthPage via v-model — mirrors the MVP refs).
const email = ref('')
const password = ref('')
const confirmPassword = ref('')
const newPassword = ref('')
const repeatPassword = ref('')
const code = ref('') // the joined 6-digit OTP (email-code + reset-password screens)

const error = ref<string | null>(null)
const submitting = ref(false)

// A one-time code (email confirmation / password reset) becomes invalid the moment it
// is used, and Supabase returns the SAME `unauthenticated` "expired or invalid" response
// whether the code was already used or truly timed out. Instead of the generic
// "invalid code" line, tell the user both possibilities and point them at a fresh code —
// the code screens carry a "Send again" action. See the auth logs analysis (2026-07-21):
// users read the repeated "expired" on a re-submitted used code as "the code lives 2 min".
const CODE_INVALID_MESSAGE =
  'This code is no longer valid — it may have already been used or expired. Request a new code below.'

// On a definitively-bad code (unauthenticated), clear the code so the same dead code
// can't be re-submitted (the Save/Confirm button disables until a fresh 6-digit code is
// entered) and show the clearer message. Returns true if it handled the error.
function handleCodeError(e: unknown): boolean {
  const apiError = (e as ApiError).error ? (e as ApiError) : null
  if (apiError?.error.code !== 'unauthenticated') return false
  code.value = ''
  error.value = CODE_INVALID_MESSAGE
  return true
}

// Disabled-until-valid gating for the current screen's primary submit button —
// restores the Epic 3 client-side guard the MVP page had (a valid email, an
// 8+-char password, a 6-digit code) so empty/malformed input never round-trips to
// the backend, and keeps handlePasswordUpdate's "validation_failed can only mean
// same_password" assumption true. Reuses the pure auth-flow validators (no
// duplication). Google + success buttons are gated on `busy` only (no form to
// validate). The confirm/repeat MATCH is intentionally NOT part of this — a
// mismatch surfaces a message at submit time (see the handlers) rather than
// silently disabling the button with no explanation.
const canSubmit = computed(() => {
  switch (state.value) {
    case 'signin':
      return canSubmitSignIn(email.value, password.value)
    case 'signup':
      return canSubmitSignUp(email.value, password.value)
    case 'email-code':
      return canSubmitCode(code.value)
    case 'reset-email':
      return canSubmitResetEmail(email.value)
    case 'reset-password':
      return canSubmitPasswordUpdate(code.value, newPassword.value)
    default:
      return true
  }
})

async function callBackend<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(`${BACKEND_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  let data: unknown
  try {
    data = await res.json()
  } catch {
    throw { error: { code: 'service_unavailable', message: 'Unexpected response from server.' } } as ApiError
  }
  if (!res.ok) throw data as ApiError
  return data as T
}

async function forwardSession(session: AuthSession): Promise<void> {
  const msg: AuthMessage = { type: 'auth/session-established', session }
  const resp = (await browser.runtime.sendMessage(msg)) as AuthMessageResponse
  if (!resp?.ok) throw new Error('Worker failed to store session')
}

// Normalize any thrown value into the mapped, user-facing error string.
function showError(e: unknown): void {
  if (!(e as ApiError).error) console.error('[SayAgain] auth unexpected error', e)
  error.value = mapApiError((e as ApiError).error ? (e as ApiError) : { error: { code: 'internal', message: '' } })
}

async function handleSignIn() {
  error.value = null
  submitting.value = true
  try {
    const session = await callBackend<AuthSession>('/auth/signin', {
      email: email.value,
      password: password.value,
    })
    await forwardSession(session)
    successVariant.value = 'signin'
    state.value = 'success'
  } catch (e) {
    showError(e)
  } finally {
    submitting.value = false
  }
}

async function handleSignUp() {
  error.value = null
  // The "Confirm password" box must match before we create the account — otherwise a
  // typo in either field would silently lock in a password the user didn't intend.
  if (password.value !== confirmPassword.value) {
    error.value = 'Passwords do not match.'
    return
  }
  submitting.value = true
  try {
    await callBackend('/auth/signup', { email: email.value, password: password.value })
    state.value = 'email-code'
  } catch (e) {
    showError(e)
  } finally {
    submitting.value = false
  }
}

// "Send again" on the email-code screen: re-issue the signup so the backend re-sends
// the confirmation code (the email + password are still held from the signup step).
async function handleResend() {
  error.value = null
  submitting.value = true
  try {
    await callBackend('/auth/signup', { email: email.value, password: password.value })
  } catch (e) {
    showError(e)
  } finally {
    submitting.value = false
  }
}

async function handleConfirmEmail() {
  error.value = null
  submitting.value = true
  try {
    const session = await callBackend<AuthSession>('/auth/confirm-email', {
      email: email.value,
      code: code.value,
    })
    await forwardSession(session)
    successVariant.value = 'signup'
    state.value = 'success'
  } catch (e) {
    if (!handleCodeError(e)) showError(e)
  } finally {
    submitting.value = false
  }
}

async function handleGoogle() {
  error.value = null
  submitting.value = true
  try {
    const redirectTo = browser.identity.getRedirectURL()
    const { url } = await callBackend<{ url: string }>('/auth/oauth/google', { redirectTo })
    const redirect = await browser.identity.launchWebAuthFlow({ url, interactive: true })
    if (!redirect) throw new OAuthError('access_denied', 'Google sign-in was cancelled.')
    const session = parseOAuthCallback(redirect)
    await forwardSession(session)
    successVariant.value = 'signin'
    state.value = 'success'
  } catch (e) {
    console.error('[SayAgain] handleGoogle failed:', e)
    if (e instanceof OAuthError) {
      error.value =
        e.code === 'access_denied'
          ? 'Google sign-in was cancelled.'
          : `Google sign-in failed: ${e.message}`
    } else if ((e as ApiError).error) {
      error.value = mapApiError(e as ApiError)
    } else {
      error.value = 'Something went wrong. Please try again.'
    }
  } finally {
    submitting.value = false
  }
}

async function handleRequestReset() {
  error.value = null
  submitting.value = true
  try {
    await callBackend('/auth/password-reset', { email: email.value })
    code.value = ''
    newPassword.value = ''
    repeatPassword.value = ''
    state.value = 'reset-password'
  } catch (e) {
    showError(e)
  } finally {
    submitting.value = false
  }
}

async function handlePasswordUpdate() {
  error.value = null
  // "Repeat new password" must match — this is the security-sensitive reset flow, so a
  // mismatch (a typo in either box) must NOT go through and set an unintended password.
  if (newPassword.value !== repeatPassword.value) {
    error.value = 'Passwords do not match.'
    return
  }
  submitting.value = true
  try {
    await callBackend('/auth/password-update', {
      email: email.value,
      code: code.value,
      newPassword: newPassword.value,
    })
    password.value = ''
    newPassword.value = ''
    repeatPassword.value = ''
    code.value = ''
    successVariant.value = 'password'
    state.value = 'success'
  } catch (e) {
    // A used/expired recovery code comes back as `unauthenticated`: clear the dead code
    // and show the "request a new code" message (handleCodeError) instead of the generic
    // "invalid code, email, or password" line.
    if (handleCodeError(e)) return
    // Annotated, not inferred: without it the literal's `code` widens to `string` and no
    // longer satisfies `ErrorCode`. The annotation also makes a typo in the fallback code a
    // compile error rather than a message that silently maps to nothing (DD-39).
    const apiError: ApiError = (e as ApiError).error
      ? (e as ApiError)
      : { error: { code: 'internal', message: '' } }
    // validation_failed here can only be same_password — length/format is guarded
    // client-side before the call (the Save button is disabled until canSubmit, i.e.
    // a 6-digit code + an 8+-char new password).
    error.value =
      apiError.error.code === 'validation_failed'
        ? 'Enter a password different from your current one.'
        : mapApiError(apiError)
  } finally {
    submitting.value = false
  }
}

// The AuthPage links (Sign up / Sign in / Forgot password / Back to sign in) emit a
// target state; just switch to it and clear the error.
function onNavigate(target: AuthState) {
  error.value = null
  state.value = target
}

// Top-left Back: from a sub-state go to sign in; from sign in there's nowhere to go —
// close the tab (the user returns to the video).
function onBack() {
  if (state.value === 'signin') closeTab()
  else onNavigate('signin')
}

function closeTab() {
  window.close()
}
</script>

<!-- Global (unscoped) document reset. The layout below is scoped to
     `.auth-page-wrap`, so it never reaches <body> — and the browser's default 8px
     body margin then shows as white strips around the dark full-viewport page.
     Zero the margin and paint the document background dark so no white edge (or
     scroll overscroll area) shows through. -->
<style>
html,
body {
  margin: 0;
  background: #0a0a0a;
}
</style>

<style scoped>
.auth-page-wrap {
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding: 40px 16px;
  min-height: 100vh;
  background: #0a0a0a;
}
</style>
