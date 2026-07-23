<template>
  <!-- Story 9.2 (AC-81): the dashboard entry tab — fixed to the page's right edge
       at mid-height on no-video YouTube pages. Visual target:
       docs/mvp/dd/minimal-design-dashboard.html (.tab). Deliberately NOT tokenized:
       it stays accent-blue with white content in BOTH themes — the brand-colored
       entry point (SRS §4.14). Shown even at 0 cards (discoverability); the count
       renders only when > 0, compact (1.2k / 15k / 1.2m — AC-82). Stays visible
       behind the opened deck (the deck's z-index is higher, per the mockup). -->
  <button
    type="button"
    :class="$style.tab"
    aria-label="Open cards"
    title="Open cards"
    @click="emit('open')"
  >
    <IconCards :size="20" />
    <span v-if="count > 0" :class="$style.n">{{ compact }}</span>
  </button>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { IconCards } from '@tabler/icons-vue'
import { formatCountCompact } from '../../lib/format-count'

const props = defineProps<{
  /** Total saved-card count; rendered compact on the tab only (AC-82). */
  count: number
}>()

const emit = defineEmits<{
  open: []
}>()

const compact = computed(() => formatCountCompact(props.count))
</script>

<style module>
.tab {
  position: fixed;
  top: 50%;
  right: 0;
  transform: translateY(-50%);
  /* Deliberate literals (not --sa-* tokens): accent-blue + white in both themes. */
  background: #3ea6ff;
  color: #fff;
  border: none;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
  padding: 10px 7px;
  border-radius: 12px 0 0 12px; /* rounded on the left only — flush to the edge */
  box-shadow: -2px 0 12px rgba(0, 0, 0, 0.25);
  /* Inside our overlay (z 9997 host): under the deck (z 50), above the page. */
  z-index: 8;
  pointer-events: auto;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}

.n {
  font-size: 11px;
  line-height: 1;
}
</style>
