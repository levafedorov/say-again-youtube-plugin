<template>
  <!-- Redesign in-player cards deck — PRESENTATIONAL ONLY. The narrow (~220px)
       over-video variant of the cards panel that docks to the RIGHT EDGE of the
       player and slides in/out. Visual target: docs/mvp/dd/minimal-design-mockup.html
       (the `.deck`). Meant to be placed inside a position: relative + overflow: hidden
       player container: it sits off-screen at translateX(100%) and slides to
       translateX(0) when `open` is true (~0.26s). Driven by props; emits
       toggleFilter / openSettings / close / play. The control-bar deck button that
       toggles `open` lives in the player chrome, not here. Icons: @tabler/icons-vue. -->
  <aside :class="[$style.deck, open && $style.deckOpen]" aria-label="Cards">
    <div :class="$style.deckhead">
      <span :class="$style.title">Cards</span>
      <span :class="$style.count">{{ count }} of {{ total }}</span>
      <span :class="$style.spacer" />
      <button
        :class="[$style.hbtn, filtered && $style.hbtnOn]"
        aria-label="This video only"
        :aria-pressed="filtered"
        @click="emit('toggleFilter')"
      >
        <IconFocus2 :size="16" />
      </button>
      <button :class="$style.hbtn" aria-label="Settings" @click="emit('openSettings')">
        <IconSettings :size="16" />
      </button>
      <button :class="$style.hbtn" aria-label="Close" @click="emit('close')">
        <IconX :size="17" />
      </button>
    </div>

    <div :class="$style.items">
      <div
        v-for="card in cards"
        :key="card.id"
        :class="$style.card"
        role="button"
        @click="emit('play', card.id)"
      >
        <IconPlayerPlay :size="14" :class="$style.cardIcon" />
        <div :class="$style.cardBody">
          <p :class="$style.p1">{{ card.phrase }}</p>
          <p :class="$style.p2">{{ card.translation }} · {{ card.timestamp }}</p>
        </div>
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { IconFocus2, IconSettings, IconX, IconPlayerPlay } from '@tabler/icons-vue'

// Minimal card shape for the in-player deck (phrase + translation + timestamp),
// mirroring the mockup's compact rows.
export interface InPlayerDeckCard {
  id: string
  phrase: string
  translation: string
  timestamp: string
}

withDefaults(
  defineProps<{
    /** Slides the deck in (translateX(0)) when true, out (translateX(100%)) when false. */
    open: boolean
    cards: InPlayerDeckCard[]
    count: number
    total?: number
    filtered?: boolean
  }>(),
  {
    total: 100,
    filtered: false,
  },
)

const emit = defineEmits<{
  toggleFilter: []
  openSettings: []
  close: []
  play: [id: string]
}>()
</script>

<style module>
.deck {
  --accent: #3ea6ff;
  --icon: #888;

  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: 220px;
  background: rgba(14, 14, 16, 0.94);
  transform: translateX(100%);
  transition: transform 0.26s ease;
  padding: 12px;
  display: flex;
  flex-direction: column;
  z-index: 6;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}

.deckOpen {
  transform: translateX(0);
}

.deckhead {
  display: flex;
  align-items: center;
  gap: 9px;
  margin-bottom: 12px;
}

.title {
  font-size: 13px;
  color: #fff;
  font-weight: 500;
}

.count {
  font-size: 11px;
  color: #888;
}

.spacer {
  flex: 1;
}

.hbtn {
  background: none;
  border: none;
  cursor: pointer;
  color: var(--icon);
  display: flex;
  align-items: center;
  padding: 0;
}

.hbtn:hover {
  color: #bbb;
}

.hbtnOn,
.hbtnOn:hover {
  color: var(--accent);
}

.items {
  display: flex;
  flex-direction: column;
  gap: 1px;
  overflow: auto;
}

.card {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 6px;
  border-radius: 7px;
  cursor: pointer;
}

.card:hover {
  background: rgba(255, 255, 255, 0.07);
}

.cardIcon {
  color: var(--icon);
  flex-shrink: 0;
}

.cardBody {
  flex: 1;
  min-width: 0;
}

.p1 {
  margin: 0;
  font-size: 12px;
  color: #fff;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.p2 {
  margin: 1px 0 0;
  font-size: 10px;
  color: #888;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
