<template>
  <!-- No ComboboxPortal (DD-03 / AC 9): content renders inline in the shadow host.
       No position="popper" (only needed for portalled content).
       Manual filtering (ignoreFilter=true): searchTerm drives filteredLangs. -->
  <ComboboxRoot
    :model-value="selectedLang"
    :ignore-filter="true"
    :disabled="disabled"
    :class="$style.root"
    @update:model-value="onSelect"
    @update:open="onOpenChange"
  >
    <ComboboxInput
      v-model="searchTerm"
      :display-value="displayLabel"
      :class="$style.input"
      placeholder="Choose language…"
    />
    <ComboboxContent :class="$style.content">
      <ComboboxItem
        v-for="lang in filteredLangs"
        :key="lang.code"
        :value="lang"
        :class="$style.item"
      >
        {{ lang.label }}
      </ComboboxItem>
      <div v-if="filteredLangs.length === 0" :class="$style.noResults">
        No languages found
      </div>
    </ComboboxContent>
  </ComboboxRoot>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import { ComboboxRoot, ComboboxInput, ComboboxContent, ComboboxItem } from 'reka-ui'
import { SUPPORTED_LANGUAGES } from '@say-again/shared'
import type { SupportedLanguage, SupportedLanguageCode } from '@say-again/shared'
import { filterLanguages } from '../lib/languages/filter-languages'

// `disabled` (Story 3.7 AC4): read-only when a registered user is offline. Reka's
// ComboboxRoot blocks selection when disabled; the input is also visually dimmed.
const props = defineProps<{ modelValue: string | null; disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [code: SupportedLanguageCode] }>()

const searchTerm = ref('')

const selectedLang = computed<SupportedLanguage | null>(
  () => SUPPORTED_LANGUAGES.find((l) => l.code === props.modelValue) ?? null,
)

const filteredLangs = computed(() => filterLanguages(searchTerm.value))

function displayLabel(lang: unknown): string {
  return (lang as SupportedLanguage | null)?.label ?? ''
}

function onSelect(lang: unknown) {
  const typedLang = lang as SupportedLanguage | null
  if (typedLang?.code) {
    emit('update:modelValue', typedLang.code as SupportedLanguageCode)
  }
}

function onOpenChange(open: boolean) {
  if (open) searchTerm.value = ''
}
</script>

<style module>
/* position: relative so ComboboxContent (position: absolute) anchors here */
.root {
  position: relative;
  width: 100%;
}

.input {
  width: 100%;
  box-sizing: border-box;
  background: #111;
  color: #eee;
  border: 1px solid #444;
  border-radius: 4px;
  padding: 5px 8px;
  font-size: 13px;
  font-family: inherit;
}

.input::placeholder {
  color: #666;
}

.input:focus {
  outline: none;
  border-color: #3b82f6;
}

/* Read-only when offline (AC4): dimmed + not-allowed cursor. Reka sets
   data-disabled on the input when ComboboxRoot is disabled. */
.input[data-disabled] {
  opacity: 0.5;
  cursor: not-allowed;
}

/* Renders inline within shadow root, no portal; max-height keeps it
   within the panel bounds (overflow: hidden on .panel in Sidebar). */
.content {
  position: absolute;
  z-index: 2;
  top: 100%;
  left: 0;
  right: 0;
  margin-top: 2px;
  background: #2a2a2a;
  border: 1px solid #444;
  border-radius: 4px;
  max-height: 160px;
  overflow-y: auto;
}

.content[data-state='closed'] {
  display: none;
}

.item {
  padding: 6px 10px;
  font-size: 13px;
  color: #eee;
  cursor: pointer;
  list-style: none;
}

.item[data-highlighted] {
  background: #3a3a3a;
  outline: none;
}

.item[data-state='checked'] {
  color: #3b82f6;
}

.noResults {
  padding: 6px 10px;
  font-size: 13px;
  color: #666;
}
</style>
