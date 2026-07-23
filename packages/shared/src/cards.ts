// Card contract shared between backend and extension (DD §5.3, DD-12, AC11).
// Zod 4 Mini schema — runtime validation on POST /cards; Card type inferred from it.
// StoredCard in the extension MUST be structurally identical to Card (AC11).
import * as z from 'zod/mini'

export const CardSchema = z.object({
  id: z.string().check(z.uuid()),
  platform: z.literal('youtube'),
  video_id: z.string(),
  video_title: z.string(),
  video_url: z.string(),
  phrase_text: z.string(),
  timestamp_seconds: z.number(),
  created_at: z.string(),
  translation: z.nullable(z.string()),
  translation_status: z.enum(['pending', 'done']),
  translation_lang: z.nullable(z.string()),
})

export type Card = z.infer<typeof CardSchema>

// Free/anon card limit — the SINGLE source for the "100" policy constant, imported by
// both the backend (ProfilesService derives card_limit from it) and the extension
// (phrases store count/limit + the sign-in merge). Kept here in `shared` so raising the
// tier is a one-line change that every surface follows (avoids the drift where one
// surface silently keeps the old value).
export const FREE_CARD_LIMIT = 100

// Max cards accepted in ONE POST /cards/bulk request (the first-sign-in merge payload).
// Derived from FREE_CARD_LIMIT so it is ALWAYS >= the free limit: if it were a smaller
// hardcoded value, raising the free tier above it would make a first-sign-in merge get
// silently truncated by the schema below — before the server-side keep-newest backstop
// ever runs — which would look like a merge bug, not a constant mismatch.
export const MAX_BULK_CARDS = FREE_CARD_LIMIT

// Bulk upload payload for POST /cards/bulk (Story 3.5, first-sign-in merge). An array of
// Cards capped at MAX_BULK_CARDS — an over-cap or abusive payload is rejected as
// validation_failed before the service ever runs (AC9).
export const BulkCardsRequestSchema = z.array(CardSchema).check(z.maxLength(MAX_BULK_CARDS))

export type BulkCardsRequest = z.infer<typeof BulkCardsRequestSchema>
