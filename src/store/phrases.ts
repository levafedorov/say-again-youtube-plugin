import { defineStore } from 'pinia'

export interface Phrase {
  id: string
  text: string
  videoId: string
  videoTitle: string
  videoUrl: string
  timestamp: number
  savedAt: number
}

export const usePhrasesStore = defineStore('phrases', {
  state: () => ({
    phrases: [] as Phrase[],
  }),
  actions: {
    save(phrase: Omit<Phrase, 'id' | 'savedAt'>) {
      this.phrases.unshift({
        ...phrase,
        id: crypto.randomUUID(),
        savedAt: Date.now(),
      })
    },
    remove(id: string) {
      this.phrases = this.phrases.filter(p => p.id !== id)
    },
  },
})
