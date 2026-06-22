import { describe, it, expect } from 'vitest'
import { buildCard, type TranslationSnapshot } from './card'
import type { SelectedPhrase } from '../capture/use-subtitle-capture'
import type { VideoInfo } from '../adapters/video-player-adapter'

const phrase: SelectedPhrase = {
  text: 'hello there',
  timestamp: 12.5,
  x: 100,
  y: 200,
}

const info: VideoInfo = {
  platform: 'youtube',
  videoId: 'abc123',
  videoTitle: 'Some Video',
  videoUrl: 'https://www.youtube.com/watch?v=abc123',
}

const pendingSnapshot: TranslationSnapshot = {
  translation: null,
  status: 'pending',
  lang: null,
}

const doneSnapshot: TranslationSnapshot = {
  translation: 'привет',
  status: 'done',
  lang: 'ru',
}

describe('buildCard', () => {
  it('assembles the full StoredCard record with pending snapshot', () => {
    const now = new Date('2026-06-19T10:00:00.000Z')
    const card = buildCard(phrase, info, now, pendingSnapshot)

    expect(card).toMatchObject({
      phrase_text: 'hello there',
      platform: 'youtube',
      video_id: 'abc123',
      video_title: 'Some Video',
      video_url: 'https://www.youtube.com/watch?v=abc123',
      timestamp_seconds: 12.5,
      created_at: '2026-06-19T10:00:00.000Z',
      translation: null,
      translation_status: 'pending',
      translation_lang: null,
    })
  })

  it('sets translation fields from a done snapshot', () => {
    const now = new Date('2026-06-19T10:00:00.000Z')
    const card = buildCard(phrase, info, now, doneSnapshot)

    expect(card.translation).toBe('привет')
    expect(card.translation_status).toBe('done')
    expect(card.translation_lang).toBe('ru')
  })

  it('pending snapshot with lang preserves lang but nulls translation text', () => {
    const snapshot: TranslationSnapshot = { translation: null, status: 'pending', lang: 'ru' }
    const card = buildCard(phrase, info, new Date(), snapshot)

    expect(card.translation).toBeNull()
    expect(card.translation_status).toBe('pending')
    expect(card.translation_lang).toBe('ru')
  })

  it('sets created_at to now.toISOString()', () => {
    const now = new Date('2020-01-02T03:04:05.678Z')
    expect(buildCard(phrase, info, now, pendingSnapshot).created_at).toBe(now.toISOString())
  })

  it('passes phrase_text and timestamp_seconds through verbatim', () => {
    const htmlish: SelectedPhrase = { text: '<b> & "quotes"', timestamp: 0, x: 0, y: 0 }
    const card = buildCard(htmlish, info, new Date(), pendingSnapshot)
    expect(card.phrase_text).toBe('<b> & "quotes"')
    expect(card.timestamp_seconds).toBe(0)
  })

  it('generates a non-empty string id', () => {
    const card = buildCard(phrase, info, new Date(), pendingSnapshot)
    expect(typeof card.id).toBe('string')
    expect(card.id.length).toBeGreaterThan(0)
  })

  it('generates a fresh id per call', () => {
    const a = buildCard(phrase, info, new Date(), pendingSnapshot)
    const b = buildCard(phrase, info, new Date(), pendingSnapshot)
    expect(a.id).not.toBe(b.id)
  })
})
