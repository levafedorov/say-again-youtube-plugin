<template>
  <div class="say-again-sidebar" :class="{ 'say-again-sidebar--collapsed': collapsed }">
    <div class="say-again-sidebar__header">
      <span class="say-again-sidebar__title">SayAgain</span>
      <button class="say-again-sidebar__toggle" @click="collapsed = !collapsed">
        {{ collapsed ? '◀' : '▶' }}
      </button>
    </div>

    <div v-if="!collapsed" class="say-again-sidebar__body">
      <p v-if="!phrases.length" class="say-again-sidebar__empty">
        Select a subtitle phrase to save it here.
      </p>

      <div v-for="phrase in phrases" :key="phrase.id" class="say-again-phrase">
        <p class="say-again-phrase__text">{{ phrase.text }}</p>
        <p class="say-again-phrase__meta" :title="phrase.videoTitle">{{ phrase.videoTitle }}</p>
        <div class="say-again-phrase__actions">
          <button class="say-again-phrase__btn" @click="replay(phrase)">▶ Play</button>
          <button class="say-again-phrase__btn say-again-phrase__btn--remove" @click="remove(phrase.id)">✕</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { storeToRefs } from 'pinia'
import { usePhrasesStore } from '../store/phrases'
import { useYoutubePlayer } from '../composables/useYoutubePlayer'
import type { Phrase } from '../store/phrases'

const store = usePhrasesStore()
const { phrases } = storeToRefs(store)
const { navigateTo } = useYoutubePlayer()
const collapsed = ref(false)

function replay(phrase: Phrase) {
  navigateTo(phrase.videoUrl, phrase.timestamp)
}

function remove(id: string) {
  store.remove(id)
}
</script>

<style>
.say-again-sidebar {
  position: fixed;
  top: 80px;
  right: 0;
  z-index: 9998;
  width: 280px;
  background: #1a1a1a;
  color: #fff;
  font-family: sans-serif;
  font-size: 13px;
  border-radius: 8px 0 0 8px;
  box-shadow: -4px 0 16px rgba(0,0,0,0.4);
  transition: width 0.2s;
}
.say-again-sidebar--collapsed {
  width: 36px;
}
.say-again-sidebar__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border-bottom: 1px solid #333;
}
.say-again-sidebar__title {
  font-weight: 700;
  font-size: 13px;
  white-space: nowrap;
  overflow: hidden;
}
.say-again-sidebar--collapsed .say-again-sidebar__title {
  display: none;
}
.say-again-sidebar__toggle {
  background: transparent;
  border: none;
  color: #fff;
  cursor: pointer;
  font-size: 12px;
  padding: 2px 4px;
}
.say-again-sidebar__body {
  max-height: calc(100vh - 160px);
  overflow-y: auto;
  padding: 8px;
}
.say-again-sidebar__empty {
  color: #888;
  text-align: center;
  padding: 16px 8px;
  line-height: 1.5;
}
.say-again-phrase {
  background: #2a2a2a;
  border-radius: 6px;
  padding: 8px 10px;
  margin-bottom: 8px;
}
.say-again-phrase__text {
  margin: 0 0 4px;
  font-weight: 600;
  line-height: 1.3;
}
.say-again-phrase__meta {
  margin: 0 0 6px;
  color: #aaa;
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.say-again-phrase__actions {
  display: flex;
  gap: 6px;
}
.say-again-phrase__btn {
  flex: 1;
  padding: 3px 6px;
  border: none;
  border-radius: 4px;
  background: #444;
  color: #fff;
  cursor: pointer;
  font-size: 11px;
}
.say-again-phrase__btn--remove {
  flex: 0;
  background: transparent;
  color: #888;
}
</style>
