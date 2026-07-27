import type { SelectedPhrase } from '../capture/use-subtitle-capture'
import type { VideoInfo } from '../adapters/video-player-adapter'
import { fromSrsState, scheduler, type Card } from '@say-again/shared'

export type TranslationStatus = 'pending' | 'done'

// StoredCard is structurally identical to the shared Card contract (AC11 — they
// must never drift). Re-exported as an alias so all existing imports keep working.
export type StoredCard = Card

// Snapshot of translation state at save time (Story 2.2). Passed into buildCard
// so it stays pure and testable. AC 3: done → text+lang set; AC 4: in-flight →
// pending + null text but lang still set (the native language at save time).
export interface TranslationSnapshot {
  translation: string | null
  status: TranslationStatus
  lang: string | null
}

// v2 (Epic 12, DD-24): the five srs_* fields joined the card.
// v3 (Epic 12 follow-up): phrase_end_seconds, so review plays the saved PHRASE rather than
// the caption line around it. Both migrations live in cards-repository.ts and are additive.
export const CARDS_SCHEMA_VERSION = 3

// Pure assembly of the persisted record. `now` injected (not `new Date()` inside)
// for deterministic tests. `snapshot` carries the translation state at save time.
export function buildCard(
  phrase: SelectedPhrase,
  info: VideoInfo,
  now: Date,
  snapshot: TranslationSnapshot,
  /** Spoken end of the phrase (sec) when per-word timing placed it; null otherwise. */
  phraseEndSeconds: number | null = null,
): StoredCard {
  return {
    id: crypto.randomUUID(),
    phrase_text: phrase.text,
    platform: 'youtube',
    video_id: info.videoId,
    video_title: info.videoTitle,
    video_url: info.videoUrl,
    timestamp_seconds: phrase.timestamp,
    phrase_end_seconds: phraseEndSeconds,
    created_at: now.toISOString(),
    translation: snapshot.translation,
    translation_status: snapshot.status,
    translation_lang: snapshot.lang,
    // A saved card enters the review queue immediately (SRS §4.17, AC-93) — the
    // scheduler owns what "immediately" means, this file does not restate it.
    ...fromSrsState(scheduler.initial(now)),
  }
}
