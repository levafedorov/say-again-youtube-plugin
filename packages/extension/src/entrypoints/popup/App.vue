<template>
  <div class="popup">
    <p>SayAgain</p>
    <!-- AC11: minimal entry to auth page. Full account hub is Story 3.6. -->
    <button @click="openAuthPage">Создать аккаунт / Войти</button>
  </div>
</template>

<script setup lang="ts">
function openAuthPage() {
  browser.tabs.create({ url: browser.runtime.getURL('auth.html') })
}
</script>

<style scoped>
.popup { padding: 12px; font-family: system-ui, sans-serif; min-width: 200px; }
button { margin-top: 8px; width: 100%; padding: 8px; cursor: pointer; }
</style>
