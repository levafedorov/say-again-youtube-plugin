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
      :class="$style.deckbtn"
      aria-label="Cards"
      :aria-pressed="uiStore.cardsPanelOpen"
      @click="uiStore.toggleCardsPanel()"
    >
      <IconCards :size="18" />
      <span :class="$style.badge">{{ phrasesStore.count }}</span>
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

const { mountEl } = useControlBarHost(props.adapter)
const phrasesStore = usePhrasesStore()
const uiStore = useUiStore()
</script>

<style module>
/* White (untinted) control-bar button, sized like a native YouTube control. The count
   sits to the right of the cards icon (mockup `.deckbtn`). */
.deckbtn {
  all: unset;
  cursor: pointer;
  color: #fff;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 6px;
  border-radius: 999px;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  transition: background 0.12s;
}

.deckbtn:hover {
  background: rgba(255, 255, 255, 0.14);
}

.badge {
  font-size: 12px;
  line-height: 1;
}
</style>
