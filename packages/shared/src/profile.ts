// Profile settings-merge contract shared between backend and extension (Story 3.5).
// Zod 4 Mini schema — runtime validation on POST /profile/merge (non-destructive
// fill-null merge, AC5/AC10). Story 3.7 adds the conventional GET/PATCH /profile
// contracts alongside it (one route = one meaning: merge = fill-null on first
// sign-in; PATCH = overwrite on later edits).
import * as z from 'zod/mini'

export const ProfileMergeRequestSchema = z.object({
  native_language: z.optional(z.nullable(z.string())),
  hover_to_pause: z.optional(z.boolean()),
})

export type ProfileMergeRequest = z.infer<typeof ProfileMergeRequestSchema>

// PATCH /profile body (Story 3.7, AC5/AC11) — the ONLY client-mutable settings.
// Deliberately mirrors ProfileMergeRequestSchema's shape. There is NO
// subscription_status / stripe_customer_id key: those are webhook-owned
// (Story 4.1) and a malicious `{ subscription_status: 'active' }` is silently
// dropped by validation (extra keys ignored), so the client can never write it.
export const ProfileUpdateRequestSchema = z.object({
  native_language: z.optional(z.nullable(z.string())),
  hover_to_pause: z.optional(z.boolean()),
})

export type ProfileUpdateRequest = z.infer<typeof ProfileUpdateRequestSchema>

// GET /profile response (Story 3.7, AC1/AC10). subscription_status is left as a
// plain string (the DB column is free-text: free|active|canceled today, but a
// future status must not break the client parse — forward-compat). card_limit is
// derived server-side (single source, DD §6): null = unlimited, 100 = free.
export const GetProfileResponseSchema = z.object({
  native_language: z.nullable(z.string()),
  hover_to_pause: z.boolean(),
  subscription_status: z.string(),
  card_limit: z.nullable(z.number()),
})

export type GetProfileResponse = z.infer<typeof GetProfileResponseSchema>
