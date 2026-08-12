<script lang="ts">
export interface LanguageOption {
  code: string
  /** Name in the language's own script (e.g. "Español"). */
  native: string
  /** English name (e.g. "Spanish"). */
  english: string
}
</script>

<template>
  <!-- Redesign settings window — PRESENTATIONAL ONLY. A window in the middle of the
       page over a dim backdrop (SRS 4.10). Visual target:
       docs/mvp/dd/minimal-design-settings.html. Meant to be placed inside a
       position: relative container; it fills it with a dim backdrop and centres the
       sheet. Two in-window views: the main list and a language sub-screen (opened
       with the "Your language" row, returned with the back arrow). Offline dims the
       controls and shows a footer note. Driven by props; emits selectLanguage /
       toggleHover / close. Icons: @tabler/icons-vue (redesign standard).
       Colors: shared --sa-* theme tokens (lib/theme/theme-tokens.css, DD-18).
       The consumer binds data-sa-theme on this component: hard "dark" over the
       player (over-video surfaces never theme, SRS §4.15), the live YouTube
       theme on the dashboard (Story 9.2); with no attribute the :host defaults keep it dark. -->
  <Transition :name="$style.fade">
    <div
      v-if="open"
      :class="$style.modal"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      @click.self="emit('close')"
      @keydown.esc.stop="onEsc"
    >
      <div :class="$style.sheet">
        <!-- ===== main view ===== -->
        <template v-if="view === 'main'">
          <div :class="$style.shead">
            <IconSettings :size="18" :class="$style.headIcon" />
            <span :class="$style.title">Settings</span>
            <span :class="$style.spacer" />
            <button :class="$style.hbtn" aria-label="Close" @click="emit('close')">
              <IconX :size="18" />
            </button>
          </div>

          <!-- Rows dim + go inert when offline (Story 3.7 AC4). -->
          <div :class="[$style.rows, !online && $style.rowsOffline]">
            <div
              :class="[$style.srow, online && $style.srowClick]"
              role="button"
              @click="openLang"
            >
              <span :class="$style.lab">Your language</span>
              <span :class="[$style.val, !selectedLabel && $style.valUnset]">
                <span>{{ selectedLabel ?? 'Not set' }}</span>
                <IconChevronRight :size="14" />
              </span>
            </div>

            <div :class="$style.srow">
              <span :class="$style.lab">Pause on hover</span>
              <SwitchRoot
                :model-value="hoverToPause"
                :disabled="!online"
                :class="$style.switchRoot"
                @update:model-value="emit('toggleHover', $event)"
              >
                <SwitchThumb :class="$style.switchThumb" />
              </SwitchRoot>
            </div>
          </div>

          <!-- Offline note (mockup: cloud-off + "Not synced"). -->
          <div v-if="!online" :class="$style.foot">
            <IconCloudOff :size="15" :class="$style.footIcon" />
            <div>
              <p :class="$style.footL1">Not synced</p>
              <p :class="$style.footL2">Settings work when you're online</p>
            </div>
          </div>
        </template>

        <!-- ===== language sub-screen ===== -->
        <template v-else>
          <div :class="$style.shead">
            <button :class="[$style.hbtn, $style.backBtn]" aria-label="Back" @click="closeLang">
              <IconArrowLeft :size="18" />
            </button>
            <span :class="$style.title">Your language</span>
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

          <div ref="listEl" :class="$style.list">
            <div
              v-for="(lang, i) in filtered"
              :key="lang.code"
              :class="[$style.lrow, i === activeIndex && $style.lrowActive]"
              role="button"
              @click="onSelect(lang.code)"
              @mousemove="activeIndex = i"
            >
              <span :class="$style.nat">{{ lang.native }}</span>
              <span :class="$style.lat">{{ lang.english }}</span>
              <span :class="$style.sp" />
              <IconCheck v-if="lang.code === nativeLanguageCode" :size="15" :class="$style.check" />
            </div>
            <div v-if="filtered.length === 0" :class="$style.empty">Nothing found</div>
          </div>
        </template>
      </div>
    </div>
  </Transition>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { SwitchRoot, SwitchThumb } from 'reka-ui'
import {
  IconSettings,
  IconX,
  IconChevronRight,
  IconArrowLeft,
  IconSearch,
  IconCheck,
  IconCloudOff,
} from '@tabler/icons-vue'

const props = withDefaults(
  defineProps<{
    open?: boolean
    /** Chosen native-language code; null → "Not set" (first-run entry point, AC-48). */
    nativeLanguageCode?: string | null
    hoverToPause: boolean
    /** Offline dims the controls and shows the "Not synced" footer (Story 3.7 AC4). */
    online?: boolean
    /** The translatable languages (single source: SUPPORTED_LANGUAGES). The component
        stays presentational — the consumer owns the list. */
    languages: LanguageOption[]
  }>(),
  {
    open: true,
    nativeLanguageCode: null,
    online: true,
  },
)

const emit = defineEmits<{
  selectLanguage: [code: string]
  toggleHover: [value: boolean]
  close: []
}>()

// In-window navigation: the main list vs the language sub-screen.
const view = ref<'main' | 'lang'>('main')
const searchTerm = ref('')
const inputEl = useTemplateRef<HTMLInputElement>('inputEl')
const listEl = useTemplateRef<HTMLElement>('listEl')
// The keyboard-focused row in the language sub-screen (index into `filtered`).
const activeIndex = ref(0)

const selectedLabel = computed<string | null>(() => {
  const match = props.languages.find((l) => l.code === props.nativeLanguageCode)
  return match ? match.native : null
})

const filtered = computed(() => {
  const q = searchTerm.value.toLowerCase().trim()
  if (!q) return props.languages
  return props.languages.filter(
    (l) => l.native.toLowerCase().includes(q) || l.english.toLowerCase().includes(q),
  )
})

function scrollActiveIntoView() {
  ;(listEl.value?.children[activeIndex.value] as HTMLElement | undefined)?.scrollIntoView({
    block: 'nearest',
  })
}
function moveActive(delta: number) {
  const n = filtered.value.length
  if (n === 0) return
  activeIndex.value = Math.min(n - 1, Math.max(0, activeIndex.value + delta))
  nextTick(scrollActiveIntoView)
}
// New search results → reset the focus to the top.
watch(filtered, () => {
  activeIndex.value = 0
})

function openLang() {
  // Offline is inert (mockup: the row only opens the picker when online).
  if (!props.online) return
  searchTerm.value = ''
  view.value = 'lang'
  const sel = props.languages.findIndex((l) => l.code === props.nativeLanguageCode)
  activeIndex.value = sel >= 0 ? sel : 0
  nextTick(() => {
    inputEl.value?.focus()
    scrollActiveIntoView()
  })
}

function closeLang() {
  view.value = 'main'
}

function onSelect(code: string) {
  emit('selectLanguage', code)
  closeLang()
}

function onEsc() {
  // Esc backs out of the sub-screen first, then closes the window.
  if (view.value === 'lang') closeLang()
  else emit('close')
}

// Keyboard isolation (Story 2.5): the language sub-screen's search box is teleported
// OUT of the main say-again-ui overlay's key guard, so stop keystrokes typed here from
// reaching YouTube's document shortcuts (k=pause, f=fullscreen, digits seek); Esc is
// handled here (back out / close) since stopping propagation hides it from the app's
// document-level Escape handler.
// Arrow keys move the keyboard focus through the language list and Enter selects it
// (redesign fix — the list was mouse-only); Esc backs out / closes.
function onSearchKeydown(e: KeyboardEvent) {
  e.stopPropagation()
  if (e.key === 'Escape') {
    onEsc()
  } else if (e.key === 'ArrowDown') {
    e.preventDefault()
    moveActive(1)
  } else if (e.key === 'ArrowUp') {
    e.preventDefault()
    moveActive(-1)
  } else if (e.key === 'Enter') {
    e.preventDefault()
    const lang = filtered.value[activeIndex.value]
    if (lang) onSelect(lang.code)
  }
}

// Going offline forces us back to the main view (the picker is unavailable).
watch(
  () => props.online,
  (online) => {
    if (!online) view.value = 'main'
  },
)
</script>

<style module>
.modal {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.45);
  z-index: 20;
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
  width: 320px;
  max-width: 86%;
  background: var(--sa-sheet-bg);
  border: 0.5px solid var(--sa-border);
  border-radius: 14px;
  padding: 16px;
  box-shadow: 0 12px 34px rgba(0, 0, 0, 0.55);
}

.shead {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
}

.headIcon {
  color: var(--sa-text);
}

.title {
  font-size: 15px;
  color: var(--sa-text);
  font-weight: 500;
}

.spacer {
  flex: 1;
}

.hbtn {
  background: none;
  border: none;
  cursor: pointer;
  color: var(--sa-icon);
  display: flex;
  align-items: center;
  padding: 0;
}

.hbtn:hover {
  color: var(--sa-text);
}

.backBtn {
  color: var(--sa-text);
}

/* Rows dim + inert when offline (AC4). */
.rows {
  transition: opacity 0.2s;
}

.rowsOffline {
  opacity: 0.45;
  pointer-events: none;
}

.srow {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 8px;
  border-radius: 8px;
  color: var(--sa-text-strong);
  font-size: 13px;
}

.srowClick {
  cursor: pointer;
}

.srowClick:hover {
  background: var(--sa-row-hover);
}

.lab {
  flex: 1;
}

.val {
  color: var(--sa-icon);
  font-size: 12px;
  display: flex;
  align-items: center;
  gap: 3px;
}

.valUnset > span {
  color: var(--sa-text-3);
}

/* Reka ships unstyled — build the on/off visuals from data-state (mockup: 36×20,
   blue when on). */
.switchRoot {
  flex: 0 0 auto;
  position: relative;
  width: 36px;
  height: 20px;
  border: none;
  border-radius: 999px;
  background: var(--sa-switch-off);
  cursor: pointer;
  padding: 0;
  transition: background 0.15s ease;
}

.switchRoot[data-state='checked'] {
  background: var(--sa-accent);
}

.switchRoot[data-disabled] {
  cursor: default;
}

.switchThumb {
  display: block;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #fff;
  transform: translateX(2px);
  transition: transform 0.15s ease;
  will-change: transform;
}

.switchThumb[data-state='checked'] {
  transform: translateX(18px);
}

/* Offline footer note. */
.foot {
  display: flex;
  margin-top: 8px;
  padding-top: 10px;
  border-top: 0.5px solid var(--sa-foot-border);
  gap: 8px;
  align-items: flex-start;
}

.footIcon {
  color: var(--sa-muted);
  margin-top: 1px;
  flex-shrink: 0;
}

.footL1 {
  margin: 0;
  font-size: 12px;
  color: var(--sa-soft-text);
}

.footL2 {
  margin: 2px 0 0;
  font-size: 11px;
  color: var(--sa-icon);
}

/* Language sub-screen. */
.searchbox {
  display: flex;
  align-items: center;
  gap: 7px;
  background: var(--sa-input-bg);
  border: 0.5px solid var(--sa-sep);
  border-radius: 9px;
  padding: 8px 10px;
  margin: 12px 0 8px;
}

.searchIcon {
  color: var(--sa-icon);
  flex-shrink: 0;
}

.searchInput {
  all: unset;
  flex: 1;
  color: var(--sa-text);
  font-size: 13px;
}

.searchInput::placeholder {
  color: var(--sa-text-3);
}

.list {
  max-height: 190px;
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
  color: var(--sa-text-strong);
  font-size: 13px;
}

.lrow:hover,
.lrowActive {
  background: var(--sa-row-hover);
}

.nat {
  color: var(--sa-text);
}

.lat {
  color: var(--sa-text-3);
  font-size: 11px;
}

.sp {
  flex: 1;
}

.check {
  color: var(--sa-accent);
}

.empty {
  padding: 12px 8px;
  color: var(--sa-icon);
  font-size: 12px;
}

/* Fade transition (mockup dim window). Referenced via :name="$style.fade". */
.fade:global(-enter-active),
.fade:global(-leave-active) {
  transition: opacity 0.2s ease;
}

.fade:global(-enter-from),
.fade:global(-leave-to) {
  opacity: 0;
}
</style>
