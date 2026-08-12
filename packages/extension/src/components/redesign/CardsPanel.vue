<template>
  <!-- Redesign "Cards" panel — PRESENTATIONAL ONLY. Driven entirely by props,
       communicates via typed emits. No store reads, no backend, no hydrate().
       Visual target: docs/mvp/dd/minimal-design-deck.html. Colors come from the
       shared --sa-* theme tokens (lib/theme/theme-tokens.css, DD-18): the container
       binds data-sa-theme="dark" | "light" on an ancestor (or this root) and the
       panel re-colors with YouTube's theme; with no attribute the tokens' :host
       defaults keep it dark. Icons: @tabler/icons-vue — the redesign standard,
       matching the wireframes (the mockup's Tabler CDN is blocked in the
       extension, so we bundle it). -->
  <div :class="$style.deck">
    <!-- ---------- header ---------- -->
    <div :class="$style.dhead">
      <IconCards :size="17" :class="$style.brandIcon" />
      <span :class="$style.title">Cards</span>
      <span :class="$style.spacer" />

      <!-- Review launcher (UX-DR-21, AC-91). Deliberately the most prominent control in
           the header — review is the core learning loop, so the quiet-at-rest rule
           (UX-DR-01) is relaxed for it. The badge carries the due count and is absent
           at zero due; the icon itself stays, because opening it is part of the habit. -->
      <button
        v-if="reviewAvailable"
        type="button"
        :class="[$style.hbtn, $style.reviewBtn]"
        :aria-label="dueCount > 0 ? `Review — ${dueCount} due` : 'Review — nothing due'"
        :title="dueCount > 0 ? `Review — ${dueCount} due` : 'Review'"
        data-testid="review-open"
        @click="emit('openReview')"
      >
        <IconBrain :size="18" />
        <span v-if="dueCount > 0" :class="$style.dueBadge" data-testid="review-due-badge">{{ dueBadgeLabel }}</span>
        <span :class="$style.tip">Review</span>
      </button>

      <!-- "This video only" filter — icon turns accent blue when on. Hidden on the
           dashboard (filterAvailable=false, Story 9.2): with no video open there is
           no "this video" to filter by. -->
      <!-- AC-71: instant styled `.tip` on hover; native `title` (same text) kept as the
           accessibility baseline. -->
      <button
        v-if="filterAvailable"
        type="button"
        :class="[$style.hbtn, filtered && $style.hbtnOn]"
        aria-label="This video only"
        title="This video only"
        :aria-pressed="filtered"
        @click="emit('toggleFilter')"
      >
        <IconFocus2 :size="16" />
        <span :class="$style.tip">This video only</span>
      </button>

      <button
        type="button"
        :class="$style.hbtn"
        aria-label="Settings"
        title="Settings"
        @click="emit('openSettings')"
      >
        <IconSettings :size="16" />
        <span :class="$style.tip">Settings</span>
      </button>

      <!-- Account: loading → spinner (session/profile resolving, avoids the Sign in →
           profile flash); guest → "Sign in" link; signed in → avatar → dropdown. -->
      <span v-if="account === 'loading'" :class="$style.acctLoading" aria-label="Loading account" role="status">
        <IconLoader2 :size="16" :class="$style.spin" />
      </span>
      <button
        v-else-if="account === 'guest'"
        type="button"
        :class="$style.guest"
        @click="emit('signIn')"
      >
        Sign in
      </button>
      <div v-else :class="$style.acctWrap" ref="acctRef">
        <button
          type="button"
          :class="$style.acctBtn"
          aria-label="Account"
          :aria-expanded="menuOpen"
          aria-haspopup="menu"
          @click.stop="toggleMenu"
        >
          <span :class="$style.avatar">{{ avatarLabel }}</span>
        </button>
        <div v-if="menuOpen" :class="$style.menu" role="menu">
          <div :class="$style.menuEmail">{{ email }}</div>
          <!-- Go Pro is hidden for a Pro account — nothing left to upgrade to. For a
               Pro account we instead offer "Manage subscription" (opens the Stripe
               Customer Portal in a new tab, where the user can cancel). -->
          <template v-if="!pro">
            <div :class="$style.msep" />
            <button
              type="button"
              :class="[$style.mi, $style.miAccent]"
              role="menuitem"
              @click="onGoPro"
            >
              <IconRocket :size="16" />Go Pro
            </button>
          </template>
          <template v-else>
            <div :class="$style.msep" />
            <button
              type="button"
              :class="$style.mi"
              role="menuitem"
              @click="onManageSubscription"
            >
              <IconExternalLink :size="16" />Manage subscription
            </button>
          </template>
          <div :class="$style.msep" />
          <button type="button" :class="$style.mi" role="menuitem" @click="onSignOut">
            <IconLogout :size="16" />Sign out
          </button>
        </div>
      </div>

      <button type="button" :class="$style.hbtn" aria-label="Close" title="Close" @click="emit('close')">
        <IconX :size="17" />
        <span :class="$style.tip">Close</span>
      </button>
    </div>

    <!-- ---------- body ---------- -->
    <div :class="$style.body">
      <!-- Empty states (derived from an empty card list + emptyReason). -->
      <div v-if="isEmpty" :class="$style.empty">
        <template v-if="emptyReason === 'inVideo'">
          <IconVideoOff :size="30" :class="$style.emptyIcon" />
          <p :class="$style.emptyL1">No cards from this video yet</p>
          <p :class="$style.emptyL2">Turn off the filter to see all your cards.</p>
        </template>
        <template v-else>
          <IconBookmark :size="30" :class="$style.emptyIcon" />
          <p :class="$style.emptyL1">Your saved cards will be here</p>
          <p :class="$style.emptyL2">Choose a phrase in the subtitles, then tap Save to keep it here.</p>
        </template>
      </div>

      <div v-else :class="$style.items">
        <div
          v-for="card in cards"
          :key="card.id"
          :class="$style.card"
          @click="emit('play', card.id)"
        >
          <IconPlayerPlay :size="14" :class="$style.cardIcon" />

          <div :class="$style.cardContent">
            <!-- Phrase: one-liner for short cards, 2-line clamp for long ones. -->
            <p :class="[$style.p1, isLong(card) ? $style.clamp2 : $style.nowrap]">
              {{ card.phrase_text }}
            </p>

            <!-- Second line: failed / loading spinner / set-language / translation. -->
            <p v-if="stateOf(card) === 'failed'" :class="$style.failed">
              <IconAlertTriangle :size="11" /><span>Translation failed</span>
              <button type="button" :class="$style.retry" @click.stop="emit('retry', card.id)">Retry</button>
            </p>
            <p v-else-if="stateOf(card) === 'loading'" :class="$style.pending">
              <IconLoader2 :size="11" :class="$style.spin" /><span>Translating…</span>
            </p>
            <p
              v-else-if="stateOf(card) === 'nolang'"
              :class="$style.setLang"
              @click.stop="emit('openSettings')"
            >
              <IconLanguage :size="11" />Set language to translate
            </p>
            <template v-else>
              <p v-if="isLong(card)" :class="[$style.p2, $style.clamp2]">{{ card.translation }}</p>
              <p v-else :class="[$style.p2, $style.nowrap]">
                {{ card.translation }} · {{ card.video_title }}
              </p>
            </template>

            <!-- Long cards get a dedicated video-title meta line with a video icon. The
                 title WRAPS (up to 2 lines) rather than being cut mid-word with an
                 ellipsis (redesign fix). -->
            <p v-if="isLong(card)" :class="$style.meta">
              <IconVideo :size="10" :class="$style.metaIcon" /><span :class="$style.metaTitle">{{ card.video_title }}</span>
            </p>
          </div>

          <!-- Delete affordance (hover-reveal — kept out of the resting look to
               preserve the mockup's clean rows, but required by the emit contract). -->
          <button
            type="button"
            :class="$style.cardDelete"
            aria-label="Delete card"
            @click.stop="emit('delete', card.id)"
          >
            <IconX :size="13" />
          </button>
        </div>
      </div>
    </div>

    <!-- ---------- footer ---------- -->
    <div :class="$style.foot">
      <template v-if="footerStatus === 'limit'">
        <IconAlertCircle :size="15" :class="$style.limitIcon" />
        <span :class="$style.limitText">You've saved {{ limitCount }} cards</span>
        <span :class="$style.spacer" />
        <button type="button" :class="$style.goPro" @click="emit('goPro')">
          <IconRocket :size="13" />Go Pro
        </button>
      </template>
      <template v-else>
        <span :class="$style.count">{{ countText }}</span>
        <template v-if="footerStatus === 'subtitles'">
          <span :class="$style.spacer" />
          <span :class="$style.footNote"><IconMessageOff :size="13" />No subtitles here</span>
        </template>
        <template v-else-if="footerStatus === 'server-problem'">
          <span :class="$style.spacer" />
          <span :class="$style.footNote"><IconServerOff :size="13" />Server problem</span>
        </template>
        <template v-else-if="footerStatus === 'offline'">
          <span :class="$style.spacer" />
          <span :class="$style.footNote"><IconCloudOff :size="13" />Not synced</span>
        </template>
        <template v-else-if="footerStatus === 'offline-anon'">
          <span :class="$style.spacer" />
          <span :class="$style.footNote"><IconCloudOff :size="13" />Offline</span>
        </template>
        <template v-else-if="!isEmpty && !pro">
          <span :class="$style.spacer" />
          <button type="button" :class="$style.goPro" @click="emit('goPro')">
            <IconRocket :size="13" />Go Pro
          </button>
        </template>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, useTemplateRef, watch, onUnmounted } from 'vue'
// Redesign standardises on Tabler icons — they match the wireframes exactly
// (minimal-design-deck.html uses ti-* classes). Per-icon named imports.
import {
  IconBrain,
  IconCards,
  IconFocus2,
  IconSettings,
  IconX,
  IconPlayerPlay,
  IconLoader2,
  IconLanguage,
  IconBookmark,
  IconAlertCircle,
  IconRocket,
  IconCloudOff,
  IconServerOff,
  IconMessageOff,
  IconVideo,
  IconVideoOff,
  IconLogout,
  IconExternalLink,
  IconAlertTriangle,
} from '@tabler/icons-vue'
import { CARD_LONG_PHRASE_CHARS, CARD_LONG_TITLE_CHARS } from '../../lib/tuning'

// Mock card shape — mirrors the fields of the real shared `Card` that matter for
// display (see packages/shared/src/cards.ts). No backend types imported so the
// component stays purely presentational.
export interface CardsPanelCard {
  id: string
  phrase_text: string
  translation: string | null
  translation_lang: string | null
  translation_status: 'pending' | 'done'
  video_title: string
  /** The background translation exhausted its automatic retries — show a
      "Translation failed" state with a Retry action instead of "Translating…". */
  failed?: boolean
}

export type FooterStatus = 'auto' | 'limit' | 'subtitles' | 'server-problem' | 'offline' | 'offline-anon'
export type EmptyReason = 'onboarding' | 'inVideo'
// 'loading' = the session/profile is still resolving (initial pull or a post-upgrade
// activation) — show a spinner instead of flashing Sign in → profile.
export type AccountState = 'loading' | 'guest' | 'signedIn'

const props = withDefaults(
  defineProps<{
    account: AccountState
    cards: CardsPanelCard[]
    filtered: boolean
    /** Whether the "This video only" filter button is offered at all — false on the
        dashboard, where no current video exists (Story 9.2, AC-83). */
    filterAvailable?: boolean
    footerStatus: FooterStatus
    /** Why the list is empty — chooses the onboarding vs "none in this video" hint. */
    emptyReason?: EmptyReason
    /**
     * Dropdown email + counts. **The defaults are placeholders, not sample data.** They used
     * to mirror the mockup — a real personal address, a real initial, and invented counts of
     * 14 and 8 — which meant a private address and made-up figures were compiled into every
     * store build. Nothing rendered them: both call sites (`content/App.vue`,
     * `content/DashboardApp.vue`) bind all four. Changed 2026-08-12; keep them inert.
     */
    email?: string
    avatarLabel?: string
    savedCount?: number
    limitCount?: number
    inVideoCount?: number
    /** Pro (unlimited) account — hides every Go Pro affordance and drops the "/limit"
        from the card count (there is no cap to count toward). */
    pro?: boolean
    /** Cards due for review right now — drives the header badge (Epic 12, AC-91). */
    dueCount?: number
    /** Whether the review launcher is offered at all. */
    reviewAvailable?: boolean
  }>(),
  {
    filterAvailable: true,
    emptyReason: 'onboarding',
    email: 'you@example.com',
    avatarLabel: '?',
    savedCount: 0,
    limitCount: 100,
    inVideoCount: 0,
    pro: false,
    dueCount: 0,
    reviewAvailable: true,
  },
)

const emit = defineEmits<{
  play: [id: string]
  delete: [id: string]
  retry: [id: string]
  toggleFilter: []
  openReview: []
  openSettings: []
  close: []
  signIn: []
  goPro: []
  manageSubscription: []
  signOut: []
}>()

const isEmpty = computed(() => props.cards.length === 0)

// A three-digit badge would push the header around; past 99 the exact number stops
// being actionable anyway ("a lot" is the message).
const dueBadgeLabel = computed(() => (props.dueCount > 99 ? '99+' : String(props.dueCount)))

// Per-card layout is derived purely from content: long text switches the card to
// a 2-line clamp + a dedicated video-title meta line (matches the deck "long"
// state); short text stays a compact one-liner. Where "long" begins is tuned in
// lib/tuning.ts (§10).
function isLong(card: CardsPanelCard): boolean {
  return (
    card.phrase_text.length > CARD_LONG_PHRASE_CHARS ||
    (card.translation !== null && card.translation.length > CARD_LONG_PHRASE_CHARS) ||
    card.video_title.length > CARD_LONG_TITLE_CHARS
  )
}

// Second-line state, derived from the card fields (mirrors Sidebar.vue's rules):
// pending+lang → still translating; no translation AND no language → the
// "Set language to translate" affordance (UX risk 1.3); otherwise show the text.
function stateOf(card: CardsPanelCard): 'failed' | 'loading' | 'nolang' | 'done' {
  // Exhausted retries win over 'loading' — the card is technically still `pending`
  // but will never fill in on its own, so we stop pretending it's translating.
  if (card.failed) return 'failed'
  if (card.translation_status === 'pending' && card.translation_lang !== null) return 'loading'
  if (card.translation === null && card.translation_lang === null) return 'nolang'
  return 'done'
}

// Footer count text — same logic as the mockup, but parameterised by props.
const countText = computed(() => {
  const total = props.savedCount
  // Pro is unlimited, so drop the "/limit" — a Pro user has no cap to count toward.
  // The singular matters at exactly one — and "1 cards" lands on the FIRST save, the one
  // moment the learner is looking straight at this footer. The fraction form is left
  // plural on purpose: "1/100 cards" counts toward a hundred, so "cards" is correct there.
  const cardsLabel = (n: number) =>
    props.pro ? `${n} ${n === 1 ? 'card' : 'cards'}` : `${n}/${props.limitCount} cards`
  if (isEmpty.value) {
    return props.emptyReason === 'inVideo'
      ? `0 in this video · ${total} total`
      : cardsLabel(0)
  }
  return props.filtered
    ? `${props.inVideoCount} in this video · ${total} total`
    : cardsLabel(props.savedCount)
})

// ---------- account dropdown (plain positioned menu, mirroring SidebarAccount) ----------
const menuOpen = ref(false)
const acctRef = useTemplateRef<HTMLElement>('acctRef')

function toggleMenu() {
  menuOpen.value = !menuOpen.value
}

function onOutside(e: MouseEvent) {
  if (acctRef.value && !e.composedPath().includes(acctRef.value)) menuOpen.value = false
}
function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') menuOpen.value = false
}

watch(menuOpen, (open) => {
  if (open) {
    document.addEventListener('mousedown', onOutside, true)
    document.addEventListener('keydown', onKeydown, true)
  } else {
    document.removeEventListener('mousedown', onOutside, true)
    document.removeEventListener('keydown', onKeydown, true)
  }
})

function onGoPro() {
  menuOpen.value = false
  emit('goPro')
}
function onManageSubscription() {
  menuOpen.value = false
  emit('manageSubscription')
}
function onSignOut() {
  menuOpen.value = false
  emit('signOut')
}

onUnmounted(() => {
  document.removeEventListener('mousedown', onOutside, true)
  document.removeEventListener('keydown', onKeydown, true)
})
</script>

<style module>
.deck {
  /* Colors: shared --sa-* tokens only (theme-tokens.css, DD-18) — no local palette. */
  position: relative;
  box-sizing: border-box;
  width: 300px;
  background: var(--sa-bg);
  color: var(--sa-text);
  border-radius: 12px;
  padding: 14px;
  display: flex;
  flex-direction: column;
  min-height: 250px;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}

/* ---------- header ---------- */
.dhead {
  display: flex;
  align-items: center;
  gap: 9px;
  margin-bottom: 12px;
}

.brandIcon {
  color: var(--sa-text);
}

.title {
  font-size: 14px;
  color: var(--sa-text);
  font-weight: 500;
}

.spacer {
  flex: 1;
}

.hbtn {
  position: relative;
  background: none;
  border: none;
  cursor: pointer;
  color: var(--sa-icon);
  display: flex;
  align-items: center;
  padding: 0;
}

.hbtn:hover {
  color: var(--sa-icon-hover);
}

.hbtnOn,
.hbtnOn:hover {
  color: var(--sa-accent);
}

/* Review launcher (UX-DR-21): a lighter accent tint so it reads as the primary
   action in the header without shouting; the badge does the rest. */
.reviewBtn {
  color: var(--sa-accent-soft);
  margin-right: 2px;
}
.reviewBtn:hover {
  color: var(--sa-accent);
}

.dueBadge {
  position: absolute;
  top: -5px;
  right: -7px;
  background: var(--sa-accent);
  color: #fff;
  font-size: 9px;
  line-height: 1;
  min-width: 14px;
  height: 14px;
  border-radius: 999px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0 3px;
  pointer-events: none;
}

/* Instant hover label (UX risk 2.1) — styled tooltip below the button, not the
   slow native title. */
.tip {
  position: absolute;
  top: calc(100% + 8px);
  left: 50%;
  transform: translateX(-50%);
  background: rgba(20, 20, 22, 0.96);
  color: #fff;
  font-size: 11px;
  padding: 3px 8px;
  border-radius: 6px;
  white-space: nowrap;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.12s;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.4);
  z-index: 9;
}

.hbtn:hover .tip {
  opacity: 1;
}

.guest {
  cursor: pointer;
  color: var(--sa-accent);
  font-size: 12px;
  background: none;
  border: none;
  padding: 0;
}

.acctWrap {
  position: relative;
  display: flex;
  align-items: center;
}

.acctBtn {
  background: none;
  border: none;
  cursor: pointer;
  padding: 0;
  display: flex;
  align-items: center;
}

.avatar {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--sa-accent);
  display: flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  font-size: 11px;
}

/* Account-slot loader — occupies the same 24px box as the avatar / Sign in so the
   header doesn't shift when the session resolves. */
.acctLoading {
  width: 24px;
  height: 24px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--sa-muted);
}

.menu {
  position: absolute;
  top: 34px;
  right: 0;
  background: var(--sa-menu-bg);
  border: 0.5px solid var(--sa-border);
  border-radius: 10px;
  padding: 5px;
  min-width: 180px;
  z-index: 5;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.4);
}

.mi {
  width: 100%;
  text-align: left;
  background: none;
  border: none;
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 9px;
  padding: 8px 10px;
  border-radius: 7px;
  color: var(--sa-text-strong);
  font-size: 13px;
}

.mi:hover {
  background: var(--sa-row-hover);
}

.miAccent {
  color: var(--sa-accent-soft);
}

.menuEmail {
  padding: 8px 10px 6px;
  font-size: 11px;
  color: var(--sa-icon);
}

.msep {
  height: 0.5px;
  background: var(--sa-sep);
  margin: 4px 6px;
}

/* ---------- body ---------- */
.body {
  flex: 1;
  /* min-height:0 lets this flex child shrink below its content inside the deck column
     so the scroll lands on .items — without it a long list grows the whole panel and
     pushes the footer below the viewport when the panel is docked full-height. */
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.items {
  flex: 1;
  min-height: 0;
  /* Scroll the card list itself; header + footer stay pinned (full-height dock). */
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.card {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 7px;
  border-radius: 8px;
  cursor: pointer;
}

.card:hover {
  background: var(--sa-card-hover);
}

.cardIcon {
  color: var(--sa-icon);
  margin-top: 2px;
  flex-shrink: 0;
}

.cardContent {
  flex: 1;
  min-width: 0;
}

.p1 {
  margin: 0;
  font-size: 12px;
  color: var(--sa-text);
  line-height: 1.35;
}

.p2 {
  margin: 3px 0 0;
  font-size: 11px;
  color: var(--sa-text-2);
  line-height: 1.35;
}

.meta {
  margin: 3px 0 0;
  font-size: 10px;
  color: var(--sa-meta);
  display: flex;
  align-items: flex-start;
  gap: 4px;
}

.metaIcon {
  flex-shrink: 0;
  margin-top: 2px;
}

/* The video title wraps up to 2 lines instead of a single-line mid-word ellipsis. */
.metaTitle {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  overflow-wrap: anywhere;
}

.nowrap {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.clamp2 {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.pending {
  margin: 3px 0 0;
  font-size: 11px;
  color: var(--sa-text-2);
  display: flex;
  align-items: flex-start;
  gap: 5px;
}

.spin {
  animation: spin 0.9s linear infinite;
  color: var(--sa-text-2);
  margin-top: 1px;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.setLang {
  margin: 3px 0 0;
  font-size: 11px;
  color: var(--sa-accent-soft);
  display: flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
}

/* Exhausted-retry state: amber "Translation failed" + an inline Retry action. */
.failed {
  margin: 3px 0 0;
  font-size: 11px;
  color: var(--sa-amber);
  display: flex;
  align-items: center;
  gap: 5px;
}

.retry {
  background: none;
  border: none;
  cursor: pointer;
  color: var(--sa-accent);
  font-size: 11px;
  padding: 0;
  margin-left: 2px;
}

.retry:hover {
  text-decoration: underline;
}

.cardDelete {
  flex-shrink: 0;
  background: none;
  border: none;
  cursor: pointer;
  color: var(--sa-icon);
  padding: 0;
  margin-top: 2px;
  opacity: 0;
  transition: opacity 0.12s;
}

.card:hover .cardDelete {
  opacity: 1;
}

.cardDelete:hover {
  color: var(--sa-text);
}

/* ---------- empty ---------- */
.empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 12px 8px;
}

.emptyIcon {
  color: var(--sa-empty-icon);
  margin-bottom: 12px;
}

.emptyL1 {
  margin: 0;
  font-size: 13px;
  color: var(--sa-soft-text);
}

.emptyL2 {
  margin: 6px 0 0;
  font-size: 11px;
  color: var(--sa-icon);
  line-height: 1.5;
  max-width: 210px;
}

/* ---------- footer ---------- */
.foot {
  margin-top: 10px;
  padding-top: 9px;
  border-top: 0.5px solid var(--sa-foot-border);
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 22px;
}

.count {
  font-size: 11px;
  color: var(--sa-icon);
}

.footNote {
  font-size: 11px;
  color: var(--sa-muted);
  display: flex;
  align-items: center;
  gap: 5px;
}

.goPro {
  background: none;
  border: none;
  cursor: pointer;
  font-size: 11px;
  color: var(--sa-accent-soft);
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 0;
}

.limitIcon {
  color: var(--sa-amber);
}

.limitText {
  font-size: 11px;
  color: var(--sa-amber-text);
}
</style>
