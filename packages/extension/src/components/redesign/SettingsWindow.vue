<script lang="ts">
// Module scope (normal <script>, not <script setup>) so the default list can be
// referenced from withDefaults below — SFC prop defaults are hoisted and cannot
// see locals declared inside <script setup>.
export interface LanguageOption {
  code: string
  /** Name in the language's own script (e.g. "Español"). */
  native: string
  /** English name (e.g. "Spanish"). */
  english: string
}

// Default list mirrors the settings mockup (native + English). The consumer can
// pass its own `languages` — the component stays purely presentational.
const DEFAULT_LANGUAGES: LanguageOption[] = [
  { code: 'en', native: 'English', english: 'English' },
  { code: 'es', native: 'Español', english: 'Spanish' },
  { code: 'fr', native: 'Français', english: 'French' },
  { code: 'de', native: 'Deutsch', english: 'German' },
  { code: 'it', native: 'Italiano', english: 'Italian' },
  { code: 'ru', native: 'Русский', english: 'Russian' },
  { code: 'pt', native: 'Português', english: 'Portuguese' },
  { code: 'nl', native: 'Nederlands', english: 'Dutch' },
  { code: 'pl', native: 'Polski', english: 'Polish' },
  { code: 'uk', native: 'Українська', english: 'Ukrainian' },
  { code: 'tr', native: 'Türkçe', english: 'Turkish' },
  { code: 'ja', native: '日本語', english: 'Japanese' },
  { code: 'zh', native: '中文', english: 'Chinese' },
  { code: 'ko', native: '한국어', english: 'Korean' },
  { code: 'ar', native: 'العربية', english: 'Arabic' },
  { code: 'hi', native: 'हिन्दी', english: 'Hindi' },
  { code: 'cs', native: 'Čeština', english: 'Czech' },
  { code: 'sv', native: 'Svenska', english: 'Swedish' },
  { code: 'fi', native: 'Suomi', english: 'Finnish' },
  { code: 'el', native: 'Ελληνικά', english: 'Greek' },
  { code: 'he', native: 'עברית', english: 'Hebrew' },
  { code: 'vi', native: 'Tiếng Việt', english: 'Vietnamese' },
]
</script>

<template>
  <!-- Redesign settings window — PRESENTATIONAL ONLY. A window in the middle of the
       page over a dim backdrop (SRS 4.10). Visual target:
       docs/mvp/dd/minimal-design-settings.html. Meant to be placed inside a
       position: relative container; it fills it with a dim backdrop and centres the
       sheet. Two in-window views: the main list and a language sub-screen (opened
       with the "Your language" row, returned with the back arrow). Offline dims the
       controls and shows a footer note. Driven by props; emits selectLanguage /
       toggleHover / close. Icons: @tabler/icons-vue (redesign standard). -->
  <Transition :name="$style.fade">
    <div
      v-if="open"
      :class="$style.modal"
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      @click.self="emit('close')"
      @keydown.esc="onEsc"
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
            />
          </div>

          <div :class="$style.list">
            <div
              v-for="lang in filtered"
              :key="lang.code"
              :class="$style.lrow"
              role="button"
              @click="onSelect(lang.code)"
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
import { computed, nextTick, ref, watch } from 'vue'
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
    languages?: LanguageOption[]
  }>(),
  {
    open: true,
    nativeLanguageCode: null,
    online: true,
    languages: () => DEFAULT_LANGUAGES,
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
const inputEl = ref<HTMLInputElement | null>(null)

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

function openLang() {
  // Offline is inert (mockup: the row only opens the picker when online).
  if (!props.online) return
  searchTerm.value = ''
  view.value = 'lang'
  nextTick(() => inputEl.value?.focus())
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
}

.sheet {
  width: 320px;
  max-width: 86%;
  background: #202020;
  border: 0.5px solid #333;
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
  color: #fff;
}

.title {
  font-size: 15px;
  color: #fff;
  font-weight: 500;
}

.spacer {
  flex: 1;
}

.hbtn {
  background: none;
  border: none;
  cursor: pointer;
  color: #888;
  display: flex;
  align-items: center;
  padding: 0;
}

.hbtn:hover {
  color: #fff;
}

.backBtn {
  color: #fff;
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
  color: #eee;
  font-size: 13px;
}

.srowClick {
  cursor: pointer;
}

.srowClick:hover {
  background: #2a2a2a;
}

.lab {
  flex: 1;
}

.val {
  color: #888;
  font-size: 12px;
  display: flex;
  align-items: center;
  gap: 3px;
}

.valUnset > span {
  color: #777;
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
  background: #444;
  cursor: pointer;
  padding: 0;
  transition: background 0.15s ease;
}

.switchRoot[data-state='checked'] {
  background: #3ea6ff;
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
  border-top: 0.5px solid #2c2c2c;
  gap: 8px;
  align-items: flex-start;
}

.footIcon {
  color: #9a9a9a;
  margin-top: 1px;
  flex-shrink: 0;
}

.footL1 {
  margin: 0;
  font-size: 12px;
  color: #cfcfcf;
}

.footL2 {
  margin: 2px 0 0;
  font-size: 11px;
  color: #888;
}

/* Language sub-screen. */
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
