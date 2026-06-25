<template>
  <div class="auth-container">
    <!-- Sign In view -->
    <div v-if="view === 'signin'" class="auth-card">
      <h1>Войти в SayAgain</h1>
      <form @submit.prevent="handleSignIn">
        <label>Email<input v-model="email" type="email" autocomplete="email" /></label>
        <label>Пароль<input v-model="password" type="password" autocomplete="current-password" /></label>
        <p v-if="error" class="error">{{ error }}</p>
        <button type="submit" :disabled="!canSign || submitting">
          {{ submitting ? 'Входим…' : 'Войти' }}
        </button>
        <button type="button" class="link" :disabled="submitting" @click="handleGoogle">Войти через Google</button>
        <button type="button" class="link" @click="view = 'signup'">Создать аккаунт</button>
      </form>
    </div>

    <!-- Sign Up view -->
    <div v-else-if="view === 'signup'" class="auth-card">
      <h1>Создать аккаунт</h1>
      <form @submit.prevent="handleSignUp">
        <label>Email<input v-model="email" type="email" autocomplete="email" /></label>
        <label>Пароль (минимум 8 символов)<input v-model="password" type="password" autocomplete="new-password" /></label>
        <p v-if="error" class="error">{{ error }}</p>
        <button type="submit" :disabled="!canSignUp || submitting">
          {{ submitting ? 'Создаём…' : 'Создать' }}
        </button>
        <button type="button" class="link" :disabled="submitting" @click="handleGoogle">Войти через Google</button>
        <button type="button" class="link" @click="view = 'signin'">Уже есть аккаунт? Войти</button>
      </form>
    </div>

    <!-- Confirm email view -->
    <div v-else-if="view === 'confirm-email'" class="auth-card">
      <h1>Подтвердите email</h1>
      <p>Введите 6-значный код, отправленный на {{ pendingEmail }}</p>
      <form @submit.prevent="handleConfirmEmail">
        <label>Код<input v-model="code" type="text" inputmode="numeric" maxlength="6" autocomplete="one-time-code" /></label>
        <p v-if="error" class="error">{{ error }}</p>
        <button type="submit" :disabled="!canCode || submitting">
          {{ submitting ? 'Проверяем…' : 'Подтвердить' }}
        </button>
      </form>
    </div>

    <!-- Signed in view -->
    <div v-else-if="view === 'signed-in'" class="auth-card">
      <h1>Вы вошли</h1>
      <p>Аккаунт подключён. Можно закрыть эту вкладку.</p>
      <button type="button" @click="handleSignOut">Выйти</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { BACKEND_URL } from '../../lib/config'
import type { AuthSession, ApiError } from '@say-again/shared'
import type { AuthMessage, AuthMessageResponse } from '../../lib/messaging/auth-message'
import {
  canSubmitSignIn,
  canSubmitSignUp,
  canSubmitCode,
  mapApiError,
} from './auth-flow'
import { parseOAuthCallback, OAuthError } from './oauth-flow'

type AuthView = 'signin' | 'signup' | 'confirm-email' | 'signed-in'

const view = ref<AuthView>('signin')
const email = ref('')
const password = ref('')
const code = ref('')
const error = ref<string | null>(null)
const submitting = ref(false)
const pendingEmail = ref('')

const canSign = computed(() => canSubmitSignIn(email.value, password.value))
const canSignUp = computed(() => canSubmitSignUp(email.value, password.value))
const canCode = computed(() => canSubmitCode(code.value))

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
  const resp = await browser.runtime.sendMessage(msg) as AuthMessageResponse
  if (!resp?.ok) throw new Error('Worker failed to store session')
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
    view.value = 'signed-in'
  } catch (e) {
    if (!(e as ApiError).error) console.error('[SayAgain] handleSignIn unexpected error', e)
    error.value = mapApiError((e as ApiError).error ? (e as ApiError) : { error: { code: 'internal', message: '' } })
  } finally {
    submitting.value = false
  }
}

async function handleSignUp() {
  error.value = null
  submitting.value = true
  try {
    await callBackend('/auth/signup', {
      email: email.value,
      password: password.value,
    })
    pendingEmail.value = email.value
    view.value = 'confirm-email'
  } catch (e) {
    if (!(e as ApiError).error) console.error('[SayAgain] handleSignUp unexpected error', e)
    error.value = mapApiError((e as ApiError).error ? (e as ApiError) : { error: { code: 'internal', message: '' } })
  } finally {
    submitting.value = false
  }
}

async function handleConfirmEmail() {
  error.value = null
  submitting.value = true
  try {
    const session = await callBackend<AuthSession>('/auth/confirm-email', {
      email: pendingEmail.value,
      code: code.value,
    })
    await forwardSession(session)
    view.value = 'signed-in'
  } catch (e) {
    if (!(e as ApiError).error) console.error('[SayAgain] handleConfirmEmail unexpected error', e)
    error.value = mapApiError((e as ApiError).error ? (e as ApiError) : { error: { code: 'internal', message: '' } })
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
    if (!redirect) throw new OAuthError('access_denied', 'Вы отменили вход через Google.')
    const session = parseOAuthCallback(redirect)
    await forwardSession(session)
    view.value = 'signed-in'
  } catch (e) {
    console.error('[SayAgain] handleGoogle failed:', e)
    if (e instanceof OAuthError) {
      error.value = e.code === 'access_denied'
        ? 'Вы отменили вход через Google.'
        : `Ошибка входа через Google: ${e.message}`
    } else if ((e as ApiError).error) {
      error.value = mapApiError(e as ApiError)
    } else {
      error.value = 'Что-то пошло не так. Попробуйте ещё раз.'
    }
  } finally {
    submitting.value = false
  }
}

async function handleSignOut() {
  const msg: AuthMessage = { type: 'auth/signout' }
  const resp = await browser.runtime.sendMessage(msg) as AuthMessageResponse
  if (!resp?.ok) console.error('[SayAgain] sign-out worker error', (resp as { ok: false; error: string } | undefined)?.error)
  view.value = 'signin'
  email.value = ''
  password.value = ''
  code.value = ''
  error.value = null
}
</script>

<style scoped>
.auth-container {
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding: 40px 16px;
  min-height: 100vh;
  font-family: system-ui, sans-serif;
}
.auth-card {
  width: 100%;
  max-width: 360px;
}
h1 { font-size: 1.4rem; margin-bottom: 20px; }
form { display: flex; flex-direction: column; gap: 12px; }
label { display: flex; flex-direction: column; gap: 4px; font-size: 0.9rem; }
input {
  padding: 8px 10px;
  border: 1px solid #ccc;
  border-radius: 6px;
  font-size: 1rem;
}
button[type="submit"] {
  padding: 10px;
  background: #5865f2;
  color: #fff;
  border: none;
  border-radius: 6px;
  cursor: pointer;
  font-size: 1rem;
}
button[type="submit"]:disabled { opacity: 0.5; cursor: not-allowed; }
.link { background: none; border: none; color: #5865f2; cursor: pointer; font-size: 0.9rem; }
.link:disabled { color: #aaa; cursor: not-allowed; }
.error { color: #c0392b; font-size: 0.85rem; margin: 0; }
</style>
