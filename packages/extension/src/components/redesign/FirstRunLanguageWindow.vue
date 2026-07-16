<template>
  <!-- Redesign first-run language window — PRESENTATIONAL ONLY. Until a language is
       set, the first phrase a user selects opens this window instead of the capture
       popup (AC-48). Visual target: docs/mvp/dd/minimal-design-first-run-language.html.
       Meant to be placed inside a position: relative player container; it fills the
       container with a dim backdrop and centres the sheet. Driven by `open` +
       `languages` + `selectedCode`; emits `select` / `close`. Follows the
       LanguagePicker search pattern but matches this mockup's styling.
       Icons: @tabler/icons-vue (redesign standard). -->
  <Transition :name="$style.fade">
    <div
      v-if="open"
      :class="$style.modal"
      role="dialog"
      aria-modal="true"
      aria-label="Choose your language"
      @click.self="emit('close')"
      @keydown.esc.stop="emit('close')"
    >
      <div :class="$style.sheet">
        <div :class="$style.mhead">
          <div :class="$style.mheadText">
            <p :class="$style.mtitle">Choose your language</p>
            <p :class="$style.mdesc">We'll translate phrases into this language</p>
          </div>
          <span :class="$style.mx" role="button" aria-label="Close" @click="emit('close')">
            <IconX :size="17" />
          </span>
        </div>

        <div :class="$style.searchbox">
          <IconSearch :size="15" :class="$style.searchIcon" />
          <input
            ref="inputEl"
            v-model="searchTerm"
            :class="$style.searchInput"
            placeholder="Start typing a language…"
            aria-label="Search languages"
            @keydown="onSearchKeydown"
            @keyup.stop
          />
        </div>

        <div :class="$style.list">
          <div
            v-for="lang in filtered"
            :key="lang.code"
            :class="$style.lrow"
            role="button"
            @click="emit('select', lang.code)"
          >
            <span :class="$style.nat">{{ lang.native }}</span>
            <span :class="$style.lat">{{ lang.english }}</span>
            <span :class="$style.sp" />
            <IconCheck v-if="lang.code === selectedCode" :size="15" :class="$style.check" />
          </div>
          <div v-if="filtered.length === 0" :class="$style.empty">Nothing found</div>
        </div>
      </div>
    </div>
  </Transition>
</template>

<script lang="ts">
export interface LanguageOption {
  code: string
  /** Name in the language's own script (e.g. "Español"). */
  native: string
  /** English name (e.g. "Spanish"). */
  english: string
}
</script>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { IconX, IconSearch, IconCheck } from '@tabler/icons-vue'

const props = withDefaults(
  defineProps<{
    open: boolean
    /** The translatable languages to show (single source: SUPPORTED_LANGUAGES). The
        component stays presentational — the consumer owns the list. */
    languages: LanguageOption[]
    /** The currently chosen language code — gets the check mark. */
    selectedCode?: string | null
  }>(),
  {
    selectedCode: null,
  },
)

const emit = defineEmits<{
  select: [code: string]
  close: []
}>()

const searchTerm = ref('')
const inputEl = ref<HTMLInputElement | null>(null)

// Keyboard isolation (Story 2.5): this window is teleported OUT of the main
// say-again-ui overlay (into the player's caption-layer host) to sit over the video,
// so the overlay's global keydown guard doesn't cover it. Stop keystrokes typed in the
// search box from reaching YouTube's document shortcuts (k=pause, f=fullscreen, digits
// seek); still handle Esc here to close, since stopping propagation also hides it from
// the app's document-level Escape handler.
function onSearchKeydown(e: KeyboardEvent) {
  e.stopPropagation()
  if (e.key === 'Escape') emit('close')
}

// Manual filtering by native OR English name (mockup parity).
const filtered = computed(() => {
  const q = searchTerm.value.toLowerCase().trim()
  if (!q) return props.languages
  return props.languages.filter(
    (l) => l.native.toLowerCase().includes(q) || l.english.toLowerCase().includes(q),
  )
})

// Reset the query and focus the search box each time the window opens.
watch(
  () => props.open,
  (open) => {
    if (open) {
      searchTerm.value = ''
      nextTick(() => inputEl.value?.focus())
    }
  },
)
</script>

<style module>
.modal {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.5);
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  /* The caption-layer host this is teleported into is pointer-events:none; the modal
     is a full interaction surface (backdrop click-to-close + the sheet), so re-enable
     pointer events on itself. */
  pointer-events: auto;
}

.sheet {
  width: 300px;
  max-width: 86%;
  background: #202020;
  border: 0.5px solid #333;
  border-radius: 14px;
  padding: 16px;
  box-shadow: 0 12px 34px rgba(0, 0, 0, 0.55);
}

.mhead {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-bottom: 2px;
}

.mheadText {
  flex: 1;
}

.mtitle {
  margin: 0;
  font-size: 15px;
  color: #fff;
  font-weight: 500;
}

.mdesc {
  margin: 3px 0 0;
  font-size: 12px;
  color: #9a9a9a;
}

.mx {
  cursor: pointer;
  color: #888;
  display: flex;
  margin-top: 2px;
}

.mx:hover {
  color: #fff;
}

.searchbox {
  display: flex;
  align-items: center;
  gap: 7px;
  background: #161616;
  border: 0.5px solid #3a3a3a;
  border-radius: 9px;
  padding: 8px 10px;
  margin: 12px 0 8px;
}

.searchIcon {
  color: #888;
  flex-shrink: 0;
}

.searchInput {
  all: unset;
  flex: 1;
  color: #fff;
  font-size: 13px;
}

.searchInput::placeholder {
  color: #777;
}

.list {
  max-height: 170px;
  overflow: auto;
  display: flex;
  flex-direction: column;
}

.lrow {
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 8px;
  border-radius: 7px;
  color: #eee;
  font-size: 13px;
}

.lrow:hover {
  background: #2a2a2a;
}

.nat {
  color: #fff;
}

.lat {
  color: #777;
  font-size: 11px;
}

.sp {
  flex: 1;
}

.check {
  color: #3ea6ff;
}

.empty {
  padding: 12px 8px;
  color: #888;
  font-size: 12px;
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
