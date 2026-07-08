<template>
  <!-- Three-state account control (DD-09, AC1–4). Inline in the shadow host — no
       teleport (DD-03); the dropdown is a plain positioned div, not a reka-ui
       portal. Reads ONLY from authStore (which pulls the sanitized view via
       message) — never chrome.storage.local or tokens (NFR13). -->
  <div :class="$style.account" ref="rootEl">
    <!-- Signed out (AC1): text link that opens the auth page in a new tab. -->
    <button
      v-if="!authStore.signedIn"
      :class="$style.signInLink"
      @click="openAuthPage"
    >
      Sign in / Sign up
    </button>

    <!-- Signed in (AC2/AC3): profile icon (distinct when pro) → dropdown. -->
    <template v-else>
      <button
        :class="[$style.iconButton, authStore.isPro && $style.pro]"
        :aria-label="authStore.isPro ? 'Pro account menu' : 'Account menu'"
        :aria-expanded="open"
        aria-haspopup="menu"
        @click="toggle"
      >
        <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true">
          <path d="M12 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10Zm0 2c-4.42 0-8 2.24-8 5v1h16v-1c0-2.76-3.58-5-8-5Z" />
        </svg>
        <span v-if="authStore.isPro" :class="$style.proBadge">PRO</span>
      </button>

      <div v-if="open" :class="$style.menu" role="menu">
        <p v-if="authStore.email" :class="$style.menuEmail">{{ authStore.email }}</p>
        <!-- Free vs pro are mutually exclusive (AC1/AC5). Free: "Go Pro" → start the
             upgrade flow (Story 4.2, AC3). Pro: "Manage subscription" → open the
             Stripe Customer Portal (Story 4.3, AC2). Both are reachable only when
             signed in, so the worker always has a session. When a cancel flips isPro
             false, this same gate reverts pro → free with no reload (AC5). -->
        <button
          v-if="!authStore.isPro"
          :class="$style.menuItem"
          role="menuitem"
          @click="onGoPro"
        >
          Go Pro
        </button>
        <button
          v-if="authStore.isPro"
          :class="$style.menuItem"
          role="menuitem"
          @click="onManageSubscription"
        >
          Manage subscription
        </button>
        <button :class="$style.menuItem" role="menuitem" @click="onSignOut">Sign out</button>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref, onUnmounted } from 'vue'
import { useAuthStore } from '../stores/auth'
import { useUiStore } from '../stores/ui'
import {
  openAuthPage as requestOpenAuthPage,
  startUpgrade,
  manageSubscription,
} from '../lib/messaging/auth-client'

const authStore = useAuthStore()
const uiStore = useUiStore()
const open = ref(false)
const rootEl = ref<HTMLElement | null>(null)

// Ask the worker to open the auth page (AC1/AC16) — the content script has no
// browser.tabs access, unlike the deleted popup.
function openAuthPage() {
  requestOpenAuthPage().catch((err) => console.error('[SayAgain] open auth page failed', err))
}

function toggle() {
  open.value ? close() : openMenu()
}

function openMenu() {
  open.value = true
  // Capture-phase listeners so an outside click / Escape closes the menu even
  // though we live inside the shadow root (composedPath crosses the boundary).
  document.addEventListener('mousedown', onOutside, true)
  document.addEventListener('keydown', onKeydown, true)
}

function close() {
  open.value = false
  document.removeEventListener('mousedown', onOutside, true)
  document.removeEventListener('keydown', onKeydown, true)
}

function onOutside(e: MouseEvent) {
  if (rootEl.value && !e.composedPath().includes(rootEl.value)) close()
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') close()
}

// "Go Pro" (Story 4.2, AC3): close the menu and start the upgrade flow. Always
// signed-in here → the worker opens the Payment Link tab directly (no pending
// intent needed). A missing Payment Link / error is logged (non-blocking); the
// sidebar's own Upgrade CTA carries the user-visible error surface.
async function onGoPro() {
  close()
  try {
    const res = await startUpgrade()
    if (!res.ok) console.error('[SayAgain] Go Pro upgrade did not open a tab:', res.reason)
  } catch (err) {
    console.error('[SayAgain] Go Pro upgrade failed', err)
  }
}

// "Manage subscription" (Story 4.3, AC2/AC14): close the menu and ask the worker to
// open the Stripe Customer Portal. Pro-only here → the worker always has a session.
// On failure nothing opens a broken tab; unlike "Go Pro" (which has the always-
// visible Upgrade CTA as its fallback surface), this pro path has NO visible surface,
// so we raise a non-blocking flash notice (Story 4.3 review) in App.vue's banner —
// a bare console.error would leave the click looking silently broken. A 'not_found'
// (data drift / a cancel racing the click) and any other error share the generic
// wording; a transient 503/network/refresh-unreachable says "try again in a moment".
const MANAGE_RETRY_NOTICE = "Couldn't open subscription management — try again."
async function onManageSubscription() {
  close()
  try {
    const res = await manageSubscription()
    if (!res.ok) {
      console.error('[SayAgain] Manage subscription did not open a tab:', res.reason)
      uiStore.flash(
        res.reason === 'unavailable'
          ? 'Subscription management is temporarily unavailable — try again in a moment.'
          : MANAGE_RETRY_NOTICE,
      )
    }
  } catch (err) {
    console.error('[SayAgain] Manage subscription failed', err)
    uiStore.flash(MANAGE_RETRY_NOTICE)
  }
}

async function onSignOut() {
  close()
  await authStore.signOut() // AC4: worker clears session + card cache, sidebar re-pulls
}

onUnmounted(close)
</script>

<style module>
.account {
  position: relative;
  display: flex;
  align-items: center;
}

.signInLink {
  cursor: pointer;
  border: none;
  background: transparent;
  color: #6ea8fe;
  font-size: 13px;
  padding: 2px 6px;
  white-space: nowrap;
}

.signInLink:hover {
  color: #9ec5ff;
  text-decoration: underline;
}

.iconButton {
  display: flex;
  align-items: center;
  gap: 3px;
  cursor: pointer;
  border: none;
  background: transparent;
  color: #aaa;
  padding: 2px 6px;
}

.iconButton:hover {
  color: #fff;
}

.pro {
  color: #f5c518;
}

.pro:hover {
  color: #ffd84d;
}

.proBadge {
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.5px;
  color: #f5c518;
}

.menu {
  position: absolute;
  top: 100%;
  right: 0;
  margin-top: 4px;
  min-width: 160px;
  background: #262626;
  border: 1px solid #3a3a3a;
  border-radius: 6px;
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.5);
  padding: 4px;
  z-index: 2;
  display: flex;
  flex-direction: column;
}

.menuEmail {
  margin: 0;
  padding: 6px 8px;
  font-size: 12px;
  color: #999;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  border-bottom: 1px solid #3a3a3a;
}

.menuItem {
  cursor: pointer;
  border: none;
  background: transparent;
  color: #eee;
  font-size: 13px;
  text-align: left;
  padding: 8px;
  border-radius: 4px;
}

.menuItem:hover {
  background: #333;
}

.disabled {
  color: #666;
  cursor: not-allowed;
}

.disabled:hover {
  background: transparent;
}
</style>
