// Profile settings-merge contract shared between backend and extension (Story 3.5).
// Zod 4 Mini schema — runtime validation on POST /profile/merge (non-destructive
// fill-null merge, AC5/AC10). Deliberately minimal: the GET /profile response and
// the full subscription_status-bearing profile type are Story 3.7's clean slate.
import * as z from 'zod/mini'

export const ProfileMergeRequestSchema = z.object({
  native_language: z.optional(z.nullable(z.string())),
  hover_to_pause: z.optional(z.boolean()),
})

export type ProfileMergeRequest = z.infer<typeof ProfileMergeRequestSchema>
