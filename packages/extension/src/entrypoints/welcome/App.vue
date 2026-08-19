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
import { SUPPORTED_LANGUAGES, type SupportedLanguageCode } from '@say-again/shared'
import { useSettingsStore } from '../../stores/settings'
import { track } from '../../lib/analytics/track'
import WelcomePage from '../../components/redesign/WelcomePage.vue'

const settings = useSettingsStore()

// NO `setAnalyticsSurface` here, deliberately. A session is meant to mean a period of
// USE, and a tab the extension opened for itself is not that — declaring a surface would
// make every install look like a viewing session and quietly spoil the one number that
// exists to be honest about usage. The events below are raised without one.

// A fresh install has nothing stored, but the page is also reachable later (the worker
// re-opens nothing, yet a viewer can bookmark it) — so read the current value rather
// than assuming "nothing chosen yet".
//
// HELD AS A PROMISE, and every click waits on it. This is the page's first screen and the
// hydrate is a round trip to the worker, so a quick hand beats it easily — and a hydrate
// that lands AFTER a choice writes the pre-choice value straight over it: for a signed-in
// user the store learns it is signed in too late, so the pick goes to local storage,
// never to the cloud profile, and then the hydrate replaces it with the cloud's null. On
// screen the choice simply undoes itself, and the person meets the "choose your language"
// window on YouTube as if they had never answered.
const hydrated = settings
  .hydrate()
  .catch((err) => console.error('[SayAgain] welcome hydrate failed', err))

onMounted(() => {
  // AFTER the hydrate, so `language_already_set` is the truth and not a default: it is
  // what separates a first arrival from a re-install, and reading it too early would
  // report every returning user as new.
  void hydrated.then(() => {
    track('welcome_opened', { language_already_set: settings.nativeLanguage !== null })
  })
})

async function onSelect(code: string) {
  await hydrated
  // Read BEFORE the write — afterwards there is no way to tell a first choice from a
  // change of mind, and counting them together would answer "do people pick a language
  // here" with a number inflated by people picking three.
  const changed = settings.nativeLanguage !== null && settings.nativeLanguage !== code
  await settings.setNativeLanguage(code).catch((err) => {
    console.error('[SayAgain] welcome language save failed', err)
  })
  track('welcome_language_chosen', { language: code as SupportedLanguageCode, changed })
}

function openYouTube() {
  track('welcome_cta_clicked', { language_set: settings.nativeLanguage !== null })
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
