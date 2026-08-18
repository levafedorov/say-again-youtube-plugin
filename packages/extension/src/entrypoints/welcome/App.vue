<template>
  <WelcomePage
    :languages="SUPPORTED_LANGUAGES"
    :selected-code="settings.nativeLanguage"
    @select="onSelect"
    @open-you-tube="openYouTube"
  />
</template>

<script setup lang="ts">
// EXP-02 — the welcome tab, opened once by the worker on install.
//
// Thin on purpose: the page itself is presentational, and the only real work here is
// writing the language through the SAME store every other surface writes it through
// (`settings.setNativeLanguage`). That matters more than it looks — the store is what
// decides whether the value goes to local storage or up to the cloud profile, so
// writing storage directly from here would have quietly diverged for signed-in users.
import { onMounted } from 'vue'
import { SUPPORTED_LANGUAGES } from '@say-again/shared'
import { useSettingsStore } from '../../stores/settings'
import WelcomePage from '../../components/redesign/WelcomePage.vue'

const settings = useSettingsStore()

// A fresh install has nothing stored, but the page is also reachable later (the worker
// re-opens nothing, yet a viewer can bookmark it) — so read the current value rather
// than assuming "nothing chosen yet".
onMounted(() => {
  settings.hydrate().catch((err) => console.error('[SayAgain] welcome hydrate failed', err))
})

function onSelect(code: string) {
  settings.setNativeLanguage(code).catch((err) => {
    console.error('[SayAgain] welcome language save failed', err)
  })
}

function openYouTube() {
  window.open('https://www.youtube.com/', '_blank', 'noopener')
}
</script>

<style>
/* The page component paints itself; this only stops the browser's default margin from
   putting a white gutter around a full-bleed dark page. */
html,
body {
  margin: 0;
  padding: 0;
  background: #0f0f0f;
}
</style>
