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

const STORAGE_KEY = 'say-again-phrases'

function load(): Phrase[] {
  try {
    return JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '[]')
  } catch {
    return []
  }
}

function persist(phrases: Phrase[]) {
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(phrases))
}

export const usePhrasesStore = defineStore('phrases', {
  state: () => ({
    phrases: load(),
  }),
  actions: {
    save(phrase: Omit<Phrase, 'id' | 'savedAt'>) {
      this.phrases.unshift({
        ...phrase,
        id: crypto.randomUUID(),
        savedAt: Date.now(),
      })
      persist(this.phrases)
    },
    remove(id: string) {
      this.phrases = this.phrases.filter(p => p.id !== id)
      persist(this.phrases)
    },
  },
})
