<template>
  <div>
    <PhraseCard :phrase="selectedPhrase" @dismiss="clearSelection" />
    <Sidebar />
  </div>
</template>

<script setup lang="ts">
import PhraseCard from '../../components/PhraseCard.vue'
import Sidebar from '../../components/Sidebar.vue'
import { useSubtitleSelection } from '../../composables/useSubtitleSelection'

const { selectedPhrase, clearSelection } = useSubtitleSelection()
</script>
