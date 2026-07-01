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

// Bulk upload payload for POST /cards/bulk (Story 3.5, first-sign-in merge).
// An array of Cards capped at the 100-card free limit — an over-cap or abusive
// payload is rejected as validation_failed before the service ever runs (AC9).
export const BulkCardsRequestSchema = z.array(CardSchema).check(z.maxLength(100))

export type BulkCardsRequest = z.infer<typeof BulkCardsRequestSchema>
