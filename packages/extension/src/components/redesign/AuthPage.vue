<template>
  <!-- Redesign auth page — PRESENTATIONAL ONLY. A standalone full page (not an
       over-video overlay). Visual target: docs/mvp/dd/minimal-design-auth.html.
       Shares one visual style with the upgrade page. Driven by `state` (+
       `successVariant` for the success copy); emits the relevant actions. Fields
       are uncontrolled (visual only); the password eye + OTP boxes are local UI.
       Icons: @tabler/icons-vue (redesign standard). -->
  <div :class="$style.page">
    <div :class="$style.top">
      <button :class="$style.back" @click="emit('back')">
        <IconArrowLeft :size="18" /><span>{{ head.back }}</span>
      </button>
      <span :class="$style.spacer" />
      <span :class="$style.mark"><IconCards :size="15" />SayAgain</span>
    </div>

    <div :class="$style.content">
      <div :class="$style.col">
        <div :class="$style.headArea">
          <div :class="[$style.badge, head.ok ? $style.badgeOk : $style.badgeBlue]">
            <component :is="head.icon" :size="24" :class="head.ok ? $style.iconOk : $style.iconBlue" />
          </div>
          <h1 :class="$style.title">{{ head.title }}</h1>
          <p :class="$style.sub">{{ head.sub }}</p>
        </div>

        <!-- ===== sign in ===== -->
        <template v-if="state === 'signin'">
          <button :class="$style.gbtn" @click="emit('google')">
            <IconBrandGoogle :size="17" />Continue with Google
          </button>
          <div :class="$style.divider">or</div>
          <input :class="$style.fld" type="email" placeholder="name@email.com" />
          <div :class="$style.fldwrap">
            <input :class="$style.fld" :type="passType('signin')" placeholder="Password" />
            <component :is="eyeIcon('signin')" :size="16" :class="$style.eye" @click="toggleReveal('signin')" />
          </div>
          <div :class="$style.forgot">
            <span :class="$style.linkSm" @click="emit('navigate', 'reset-email')">Forgot your password?</span>
          </div>
          <button :class="$style.pbtn" @click="emit('signIn')">
            <IconLogin2 :size="16" />Sign in
          </button>
          <p :class="$style.foot">
            No account? <span :class="$style.link" @click="emit('navigate', 'signup')">Sign up</span>
          </p>
        </template>

        <!-- ===== sign up ===== -->
        <template v-else-if="state === 'signup'">
          <button :class="$style.gbtn" @click="emit('google')">
            <IconBrandGoogle :size="17" />Continue with Google
          </button>
          <div :class="$style.divider">or</div>
          <input :class="$style.fld" type="email" placeholder="name@email.com" />
          <div :class="$style.fldwrap">
            <input :class="$style.fld" :type="passType('new')" placeholder="Create a password" />
            <component :is="eyeIcon('new')" :size="16" :class="$style.eye" @click="toggleReveal('new')" />
          </div>
          <div :class="$style.fldwrap">
            <input :class="$style.fld" :type="passType('confirm')" placeholder="Confirm password" />
            <component :is="eyeIcon('confirm')" :size="16" :class="$style.eye" @click="toggleReveal('confirm')" />
          </div>
          <button :class="$style.pbtn" @click="emit('signUp')">
            <IconUserPlus :size="16" />Create account
          </button>
          <p :class="$style.footTight">By signing up, you agree to the terms and privacy policy.</p>
          <p :class="$style.foot">
            Have an account? <span :class="$style.link" @click="emit('navigate', 'signin')">Sign in</span>
          </p>
        </template>

        <!-- ===== email code (OTP) ===== -->
        <template v-else-if="state === 'email-code'">
          <div :class="$style.codebox">
            <input
              v-for="(_, idx) in 6"
              :key="idx"
              :class="[$style.cbox, otp[idx] && $style.cboxFilled]"
              inputmode="numeric"
              maxlength="1"
              :value="otp[idx]"
              @input="onOtpInput($event, idx)"
              @keydown="onOtpKeydown($event, idx)"
            />
          </div>
          <button :class="$style.pbtn" @click="emit('confirmCode')">
            <IconCircleCheck :size="16" />Confirm
          </button>
          <p :class="$style.foot">
            No code? <span :class="$style.link" @click="emit('resendCode')">Send again</span>
          </p>
        </template>

        <!-- ===== reset · email ===== -->
        <template v-else-if="state === 'reset-email'">
          <input :class="$style.fld" type="email" placeholder="name@email.com" />
          <button :class="$style.pbtn" @click="emit('sendResetCode')">
            <IconSend :size="16" />Send code
          </button>
          <p :class="$style.foot">
            <span :class="$style.link" @click="emit('navigate', 'signin')">← Back to sign in</span>
          </p>
        </template>

        <!-- ===== reset · password ===== -->
        <template v-else-if="state === 'reset-password'">
          <div :class="$style.codebox">
            <input
              v-for="(_, idx) in 6"
              :key="idx"
              :class="[$style.cbox, otp[idx] && $style.cboxFilled]"
              inputmode="numeric"
              maxlength="1"
              :value="otp[idx]"
              @input="onOtpInput($event, idx)"
              @keydown="onOtpKeydown($event, idx)"
            />
          </div>
          <div :class="$style.fldwrap">
            <input :class="$style.fld" :type="passType('new')" placeholder="New password" />
            <component :is="eyeIcon('new')" :size="16" :class="$style.eye" @click="toggleReveal('new')" />
          </div>
          <div :class="$style.fldwrap">
            <input :class="$style.fld" :type="passType('repeat')" placeholder="Repeat new password" />
            <component :is="eyeIcon('repeat')" :size="16" :class="$style.eye" @click="toggleReveal('repeat')" />
          </div>
          <button :class="$style.pbtn" @click="emit('savePassword')">
            <IconCheck :size="16" />Save password
          </button>
        </template>

        <!-- ===== success ===== -->
        <template v-else>
          <button
            v-if="successVariant === 'password'"
            :class="$style.pbtn"
            @click="emit('navigate', 'signin')"
          >
            <IconLogin2 :size="16" />Sign in
          </button>
          <button v-else :class="$style.pbtn" @click="emit('backToVideo')">
            <IconPlayerPlay :size="16" />Back to the video
          </button>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch, type Component } from 'vue'
import {
  IconArrowLeft,
  IconCards,
  IconBrandGoogle,
  IconLogin2,
  IconUserPlus,
  IconMailCheck,
  IconLockQuestion,
  IconLockCog,
  IconCircleCheck,
  IconEye,
  IconEyeOff,
  IconSend,
  IconCheck,
  IconPlayerPlay,
} from '@tabler/icons-vue'

export type AuthState =
  | 'signin'
  | 'signup'
  | 'email-code'
  | 'reset-email'
  | 'reset-password'
  | 'success'

export type SuccessVariant = 'signup' | 'signin' | 'password'

const props = withDefaults(
  defineProps<{
    state: AuthState
    /** Which success copy to show when state === 'success'. */
    successVariant?: SuccessVariant
    /** Address shown in the confirm/reset copy. */
    email?: string
  }>(),
  {
    successVariant: 'signin',
    email: 'name@email.com',
  },
)

const emit = defineEmits<{
  google: []
  signIn: []
  signUp: []
  confirmCode: []
  resendCode: []
  sendResetCode: []
  savePassword: []
  backToVideo: []
  back: []
  navigate: [state: AuthState]
}>()

interface HeadConfig {
  icon: Component
  title: string
  sub: string
  back: string
  ok: boolean
}

const head = computed<HeadConfig>(() => {
  switch (props.state) {
    case 'signin':
      return { icon: IconLogin2, title: 'Sign in', sub: 'Sign in so your cards live in the cloud.', back: 'Back', ok: false }
    case 'signup':
      return { icon: IconUserPlus, title: 'Sign up', sub: 'Create an account — 100 cards free.', back: 'Back', ok: false }
    case 'email-code':
      return { icon: IconMailCheck, title: 'Confirm your email', sub: `We sent a code to ${props.email}`, back: 'Back', ok: false }
    case 'reset-email':
      return { icon: IconLockQuestion, title: 'Reset password', sub: "Enter your email and we'll send a code.", back: 'To sign in', ok: false }
    case 'reset-password':
      return { icon: IconLockCog, title: 'New password', sub: 'Enter the code from the email and a new password.', back: 'Back', ok: false }
    default:
      return successHead(props.successVariant)
  }
})

function successHead(variant: SuccessVariant): HeadConfig {
  const base = { icon: IconCircleCheck, back: 'Back', ok: true }
  if (variant === 'signup')
    return { ...base, title: 'Account created', sub: 'Welcome to SayAgain! Your saved cards are now in your account.' }
  if (variant === 'password')
    return { ...base, title: 'Password changed', sub: 'You can sign in with your new password now.' }
  return { ...base, title: "You're in", sub: 'Welcome back! Your cards are loaded from your account.' }
}

// Password reveal (the eye) — local UI state keyed per field.
const revealed = reactive<Record<string, boolean>>({})
function toggleReveal(key: string) {
  revealed[key] = !revealed[key]
}
function passType(key: string): 'text' | 'password' {
  return revealed[key] ? 'text' : 'password'
}
function eyeIcon(key: string): Component {
  return revealed[key] ? IconEyeOff : IconEye
}

// OTP — six single-char boxes with auto-advance / backspace (local UI only).
const otp = ref<string[]>(['', '', '', '', '', ''])

function siblingInput(el: HTMLElement, idx: number): HTMLInputElement | undefined {
  return el.parentElement?.children[idx] as HTMLInputElement | undefined
}
function onOtpInput(e: Event, idx: number) {
  const input = e.target as HTMLInputElement
  const val = input.value.replace(/\D/g, '').slice(-1)
  otp.value[idx] = val
  input.value = val
  if (val && idx < 5) siblingInput(input, idx + 1)?.focus()
}
function onOtpKeydown(e: KeyboardEvent, idx: number) {
  if (e.key === 'Backspace' && !otp.value[idx] && idx > 0) {
    siblingInput(e.target as HTMLElement, idx - 1)?.focus()
  }
}

// Reset the OTP whenever we leave/enter a code screen so switching states in the
// preview starts clean.
watch(
  () => props.state,
  () => {
    otp.value = ['', '', '', '', '', '']
  },
)
</script>

<style module>
.page {
  --accent: #3ea6ff;
  --accent-soft: #8cc8ff;
  --ok: #4caf7d;

  width: 100%;
  max-width: 640px;
  background: #0f0f0f;
  border-radius: 14px;
  overflow: hidden;
  border: 0.5px solid #262626;
  color: #fff;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}

.top {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 14px 20px;
  border-bottom: 0.5px solid #1f1f1f;
}

.back {
  all: unset;
  cursor: pointer;
  color: #888;
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 13px;
}

.back:hover {
  color: #ccc;
}

.mark {
  display: flex;
  align-items: center;
  gap: 4px;
  color: #666;
  font-size: 12px;
}

.spacer {
  flex: 1;
}

.content {
  padding: 44px 24px 48px;
}

.col {
  max-width: 320px;
  margin: 0 auto;
}

.headArea {
  text-align: center;
  margin-bottom: 24px;
}

.badge {
  width: 48px;
  height: 48px;
  border-radius: 14px;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0 auto 14px;
}

.badgeBlue {
  background: rgba(62, 166, 255, 0.12);
  border: 1px solid #2f5a80;
}

.badgeOk {
  background: rgba(76, 175, 125, 0.12);
  border: 1px solid #2f6b4f;
}

.iconBlue {
  color: var(--accent);
}

.iconOk {
  color: var(--ok);
}

.title {
  margin: 0 0 6px;
  font-size: 22px;
  font-weight: 500;
  color: #fff;
}

.sub {
  margin: 0;
  font-size: 13px;
  color: #9a9a9a;
  line-height: 1.5;
}

.fld {
  width: 100%;
  /* Match the buttons' border-box sizing so inputs and buttons share one width and
     line up edge-to-edge (the mockup relies on a global box-sizing: border-box; our
     CSS Modules have no such reset, so set it here). */
  box-sizing: border-box;
  background: #161616;
  border: 0.5px solid #3a3a3a;
  border-radius: 10px;
  padding: 12px;
  color: #fff;
  font-size: 14px;
  outline: none;
  margin-bottom: 10px;
}

.fld::placeholder {
  color: #666;
}

.fld:focus {
  border-color: var(--accent);
}

.fldwrap {
  position: relative;
}

.eye {
  position: absolute;
  right: 12px;
  top: 12px;
  cursor: pointer;
  color: #888;
}

.eye:hover {
  color: #ccc;
}

.gbtn {
  all: unset;
  box-sizing: border-box;
  width: 100%;
  cursor: pointer;
  background: #fff;
  color: #1a1a1a;
  font-size: 14px;
  font-weight: 500;
  padding: 12px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  margin-bottom: 14px;
}

.pbtn {
  all: unset;
  box-sizing: border-box;
  width: 100%;
  cursor: pointer;
  background: var(--accent);
  color: #fff;
  font-size: 14px;
  font-weight: 500;
  padding: 13px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-top: 2px;
}

.pbtn:hover {
  background: #2f96f0;
}

.divider {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 14px 0;
  color: #666;
  font-size: 12px;
}

.divider::before,
.divider::after {
  content: '';
  flex: 1;
  height: 0.5px;
  background: #2b2b2b;
}

.link {
  color: var(--accent-soft);
  cursor: pointer;
}

.link:hover {
  text-decoration: underline;
}

.linkSm {
  color: var(--accent-soft);
  cursor: pointer;
  font-size: 12px;
}

.linkSm:hover {
  text-decoration: underline;
}

.foot {
  text-align: center;
  font-size: 13px;
  color: #888;
  margin-top: 18px;
}

.footTight {
  text-align: center;
  font-size: 13px;
  color: #888;
  margin-top: 14px;
}

.forgot {
  text-align: right;
  margin: -2px 0 12px;
}

.codebox {
  display: flex;
  gap: 8px;
  justify-content: center;
  margin: 6px 0 14px;
}

.cbox {
  all: unset;
  width: 40px;
  height: 48px;
  border: 0.5px solid #3a3a3a;
  border-radius: 10px;
  background: #161616;
  color: #fff;
  font-size: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
}

.cbox:focus {
  border-color: var(--accent);
}

.cboxFilled {
  border-color: var(--accent);
}
</style>
