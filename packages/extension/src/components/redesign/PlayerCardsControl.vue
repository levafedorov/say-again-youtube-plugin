<template>
  <!-- Story 5.2: the redesign's control-bar Cards button. It has no markup of its own
       in the app's shadow tree — it Teleports the button into a host that
       useControlBarHost keeps injected in YouTube's player chrome (right cluster on a
       wide player, top-left corner on a narrow one). The host's shadow carries a copy
       of the app's CSS, so these CSS-module classes style the Teleported button.
       Visual target: minimal-design-mockup.html `.deckbtn` (cards icon + count). -->
  <Teleport v-if="mountEl" :to="mountEl">
    <button
      type="button"
      :class="[$style.deckbtn, uiStore.cardsSavedFlash && $style.deckbtnSaved]"
      aria-label="Cards"
      title="Cards"
      :aria-pressed="uiStore.cardsPanelOpen"
      @click="uiStore.toggleCardsPanel()"
    >
      <IconCards :size="18" />
      <span :class="$style.badge">{{ phrasesStore.count }}</span>
      <!-- AC-71 + DD-15(b): instant styled hover label, inline (no portal, DD-03 intact).
           Placement-aware so it never overflows the player clip: ABOVE the button in the
           bottom control bar (wide), BELOW it in the top-left corner (narrow). Native
           `title` above is the a11y baseline. -->
      <span :class="[$style.tip, placement === 'narrow' ? $style.tipBelow : $style.tipAbove]">Cards</span>
    </button>
  </Teleport>
</template>

<script setup lang="ts">
import { IconCards } from '@tabler/icons-vue'
import { YouTubePlayerAdapter } from '../../lib/adapters/youtube-player-adapter'
import { useControlBarHost } from '../../lib/player-ui/use-control-bar-host'
import { usePhrasesStore } from '../../stores/phrases'
import { useUiStore } from '../../stores/ui'

const props = defineProps<{ adapter: YouTubePlayerAdapter }>()

const { mountEl, placement } = useControlBarHost(props.adapter, { label: 'cards' })
const phrasesStore = usePhrasesStore()
const uiStore = useUiStore()
</script>

<style module>
/* White (untinted) control-bar button, sized like a native YouTube control. The count
   sits to the right of the cards icon (mockup `.deckbtn`). */
.deckbtn {
  all: unset;
  position: relative; /* anchor for the hover label */
  cursor: pointer;
  color: #fff;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 6px;
  border-radius: 999px;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  transition: background 0.15s, color 0.15s;
}

.deckbtn:hover {
  background: rgba(255, 255, 255, 0.14);
}

/* Redesign fix: a brief blue flash right after a save (~2s, same as the "Saved!"
   banner) — a quick confirmation the card landed in the deck. */
.deckbtnSaved {
  color: #3ea6ff;
  background: rgba(62, 166, 255, 0.18);
}

.badge {
  font-size: 12px;
  line-height: 1;
}

/* DD-15(b): instant hover label, inline (no portal, DD-03 intact), placement-aware so it
   stays within the player clip — ABOVE the button in the bottom control bar (wide),
   BELOW it in the top-left corner (narrow, where an above-label would clip the top). */
.tip {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  background: rgba(20, 20, 22, 0.96);
  color: #fff;
  font-size: 11px;
  padding: 3px 8px;
  border-radius: 6px;
  white-space: nowrap;
  height: fit-content; /* cap height to content (never stretch in the control-bar host) */
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.12s;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.4);
  z-index: 9;
}

.tipAbove {
  bottom: calc(100% + 8px);
}

.tipBelow {
  top: calc(100% + 8px);
}

.deckbtn:hover .tip {
  opacity: 1;
}
</style>
