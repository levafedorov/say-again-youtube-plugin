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
