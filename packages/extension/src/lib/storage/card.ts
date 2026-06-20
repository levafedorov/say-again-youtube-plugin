import type { SelectedPhrase } from '../capture/use-subtitle-capture'
import type { VideoInfo } from '../adapters/video-player-adapter'

export type TranslationStatus = 'pending' | 'done'

// Snake_case shape mirrors the DD §6 `cards` table so the Epic 3 cloud upload
// (POST /cards) maps field-for-field with no rename/transform.
export interface StoredCard {
  id: string                       // crypto.randomUUID()
  phrase_text: string              // plain text, exact selection
  platform: 'youtube'             // VideoInfo.platform for MVP
  video_id: string
  video_title: string
  video_url: string
  timestamp_seconds: number        // SelectedPhrase.timestamp (already in seconds)
  created_at: string               // ISO 8601 UTC, e.g. new Date().toISOString()
  translation: string | null       // null this story (Epic 2 fills it)
  translation_status: TranslationStatus  // 'pending' this story
  translation_lang: string | null  // null this story (Epic 2 sets it)
}

export const CARDS_SCHEMA_VERSION = 1

// Pure assembly of the persisted record. `now` is injected (not `new Date()`
// inside) so the timestamp is deterministically testable. `phrase.text` is
// already trimmed plain text from capture — passed through verbatim; XSS is
// prevented at render time by Vue interpolation, never by escaping on store
// (the Epic 3 dedup key is exact phrase_text equality).
export function buildCard(phrase: SelectedPhrase, info: VideoInfo, now: Date): StoredCard {
  return {
    id: crypto.randomUUID(),
    phrase_text: phrase.text,
    platform: 'youtube',
    video_id: info.videoId,
    video_title: info.videoTitle,
    video_url: info.videoUrl,
    timestamp_seconds: phrase.timestamp,
    created_at: now.toISOString(),
    translation: null,
    translation_status: 'pending',
    translation_lang: null,
  }
}
