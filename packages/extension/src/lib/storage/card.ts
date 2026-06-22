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
  translation: string | null       // translation text, or null if pending/unavailable
  translation_status: TranslationStatus
  translation_lang: string | null  // language code at save time (Story 2.2+)
}

// Snapshot of translation state at save time (Story 2.2). Passed into buildCard
// so it stays pure and testable. AC 3: done → text+lang set; AC 4: in-flight →
// pending + null text but lang still set (the native language at save time).
export interface TranslationSnapshot {
  translation: string | null
  status: TranslationStatus
  lang: string | null
}

export const CARDS_SCHEMA_VERSION = 1

// Pure assembly of the persisted record. `now` injected (not `new Date()` inside)
// for deterministic tests. `snapshot` carries the translation state at save time.
export function buildCard(
  phrase: SelectedPhrase,
  info: VideoInfo,
  now: Date,
  snapshot: TranslationSnapshot,
): StoredCard {
  return {
    id: crypto.randomUUID(),
    phrase_text: phrase.text,
    platform: 'youtube',
    video_id: info.videoId,
    video_title: info.videoTitle,
    video_url: info.videoUrl,
    timestamp_seconds: phrase.timestamp,
    created_at: now.toISOString(),
    translation: snapshot.translation,
    translation_status: snapshot.status,
    translation_lang: snapshot.lang,
  }
}
