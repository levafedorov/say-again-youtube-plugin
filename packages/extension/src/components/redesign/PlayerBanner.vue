<template>
  <!-- Redesign player banner — PRESENTATIONAL ONLY. A quiet notice over the video,
       top-center like YouTube's own notices. Visual target:
       docs/mvp/dd/minimal-design-player-banner.html. Meant to be placed inside a
       position: relative player container (the consumer positions the player; the
       banner pins itself top-center). Driven by `status`; null → nothing renders.
       Colour language: amber = attention/blocked, gray = passive info, green =
       success, blue = action. Icons: @tabler/icons-vue (redesign standard). -->
  <Transition :name="$style.fade">
    <div v-if="status" :class="$style.banner" role="status" aria-live="polite">
      <div :class="$style.shell">
        <!-- no-subtitles: the main blocker — without CC you can't capture. -->
        <template v-if="status === 'no-subtitles'">
          <IconMessageOff :size="16" :class="$style.amber" />
          <span :class="$style.txt">No subtitles here — turn on subtitles to save phrases</span>
          <span :class="$style.x" role="button" aria-label="Dismiss" @click="emit('dismiss')">
            <IconX :size="15" />
          </span>
        </template>

        <!-- limit: same wording as the panel footer + popup — one language. -->
        <template v-else-if="status === 'limit'">
          <IconAlertCircle :size="16" :class="$style.amber" />
          <span :class="$style.txt">You've saved {{ limitCount }} cards</span>
          <span :class="$style.act" role="button" aria-label="Go Pro" @click="emit('goPro')">
            <IconRocket :size="13" />Go Pro
          </span>
        </template>

        <!-- activating-pro: a Go Pro checkout was OPENED and the poll is waiting to see
             whether the webhook flips the account to Pro. Blue = action in progress.
             The wording says CHECKING, not activating: opening the checkout is the only
             thing we actually know happened. The user may close the Stripe tab without
             paying and would still watch this banner for the length of the poll, so
             "Activating your subscription…" announced an activation nobody started. -->
        <template v-else-if="status === 'activating-pro'">
          <IconLoader2 :size="16" :class="[$style.action, $style.spin]" />
          <span :class="$style.txt">Checking your subscription…</span>
        </template>

        <!-- session-lost: an involuntary sign-out — the refresh token is dead, the ONE
             case the app can't recover from on its own (a plain network outage does NOT
             trigger this), so it must ask the user to sign in again. Amber = attention;
             dismissible — the user can keep watching, cards still save locally. -->
        <template v-else-if="status === 'session-lost'">
          <IconLogout :size="16" :class="$style.amber" />
          <span :class="$style.txt">Your session ended — sign in again</span>
          <span :class="$style.act" role="button" aria-label="Sign in" @click="emit('signIn')">
            <IconLogin :size="13" />Sign in
          </span>
          <span :class="$style.x" role="button" aria-label="Dismiss" @click="emit('dismiss')">
            <IconX :size="15" />
          </span>
        </template>

        <!-- offline: no connectivity (a translate network error). Plain "Offline" for
             both audiences; passive info — cards save locally and sync when back online. -->
        <template v-else-if="status === 'offline'">
          <IconCloudOff :size="16" :class="$style.gray" />
          <span :class="$style.txt">Offline</span>
        </template>

        <!-- server-problem: the backend was REACHED but answered 503 (e.g. the translation
             vendor is down) — you're online, so it's distinct from 'offline'. Amber =
             attention (something's wrong on our side). Signed-in only. -->
        <template v-else-if="status === 'server-problem'">
          <IconServerOff :size="16" :class="$style.amber" />
          <span :class="$style.txt">Server problem</span>
        </template>

        <!-- saved: success, auto-hides after ~2s. -->
        <template v-else-if="status === 'saved'">
          <IconCircleCheck :size="16" :class="$style.green" />
          <span :class="$style.txt">Saved!</span>
        </template>
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { watch, onUnmounted } from 'vue'
import {
  IconMessageOff,
  IconAlertCircle,
  IconCloudOff,
  IconServerOff,
  IconCircleCheck,
  IconRocket,
  IconLoader2,
  IconX,
  IconLogout,
  IconLogin,
} from '@tabler/icons-vue'
import { CARDS_SAVED_FLASH_MS } from '../../lib/tuning'

export type BannerStatus =
  | 'no-subtitles'
  | 'limit'
  | 'offline'
  | 'server-problem'
  | 'saved'
  | 'activating-pro'
  | 'session-lost'

const props = withDefaults(
  defineProps<{
    /** Which notice to show. null → nothing rendered (resting state). */
    status: BannerStatus | null
    limitCount?: number
    /** ms before the success banner auto-hides (emits `dismiss`). */
    savedTimeout?: number
  }>(),
  {
    limitCount: 100,
    savedTimeout: CARDS_SAVED_FLASH_MS,
  },
)

const emit = defineEmits<{
  dismiss: []
  goPro: []
  signIn: []
}>()

// The success banner is self-dismissing, for the same beat the Cards button flashes
// (CARDS_SAVED_FLASH_MS — lib/tuning.ts §8). The timer only fires for 'saved'; every
// other status is persistent until the parent changes it.
let hideTimer: ReturnType<typeof setTimeout> | null = null
function clearHideTimer() {
  if (hideTimer !== null) {
    clearTimeout(hideTimer)
    hideTimer = null
  }
}

watch(
  () => props.status,
  (status) => {
    clearHideTimer()
    if (status === 'saved') {
      hideTimer = setTimeout(() => emit('dismiss'), props.savedTimeout)
    }
  },
  { immediate: true },
)

onUnmounted(clearHideTimer)
</script>

<style module>
.banner {
  /* Palette (from minimal-design-player-banner.html) — local tokens. */
  --amber: #e0a030;
  --gray: #9a9a9a;
  --green: #4caf7d;
  --action: #8cc8ff;

  position: absolute;
  top: 14px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 5;
  max-width: 90%;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}

.shell {
  /* The overlay host is pointer-events:none (clicks pass through to the video); the
     pill re-enables them so its Dismiss/Go Pro controls are clickable. */
  pointer-events: auto;
  display: flex;
  align-items: center;
  gap: 9px;
  background: rgba(18, 18, 20, 0.94);
  border: 0.5px solid rgba(255, 255, 255, 0.12);
  border-radius: 999px;
  padding: 8px 12px;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.4);
}

.txt {
  font-size: 12px;
  color: #eee;
}

.x {
  cursor: pointer;
  color: #888;
  display: flex;
  margin-left: 2px;
}

.x:hover {
  color: #fff;
}

.act {
  cursor: pointer;
  font-size: 12px;
  color: var(--action);
  display: flex;
  align-items: center;
  gap: 4px;
  margin-left: 2px;
}

.amber {
  color: var(--amber);
}

.gray {
  color: var(--gray);
}

.action {
  color: var(--action);
}

.spin {
  animation: sayagain-banner-spin 0.8s linear infinite;
}

@keyframes sayagain-banner-spin {
  to {
    transform: rotate(360deg);
  }
}

.green {
  color: var(--green);
}

/* Fade transition (mockup: opacity .2s). Referenced via :name="$style.fade". */
.fade:global(-enter-active),
.fade:global(-leave-active) {
  transition: opacity 0.2s ease;
}

.fade:global(-enter-from),
.fade:global(-leave-to) {
  opacity: 0;
}
</style>
