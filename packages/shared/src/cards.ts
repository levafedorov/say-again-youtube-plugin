// Card contract shared between backend and extension (DD §5.3, DD-12, AC11).
// Zod 4 Mini schema — runtime validation on POST /cards; Card type inferred from it.
// StoredCard in the extension MUST be structurally identical to Card (AC11).
import * as z from 'zod/mini'
import { INITIAL_EASE, MAX_EASE, MAX_INTERVAL_DAYS, MIN_EASE, type SrsState } from './srs/index.js'

export const CardSchema = z.object({
  id: z.string().check(z.uuid()),
  platform: z.literal('youtube'),
  video_id: z.string(),
  video_title: z.string(),
  video_url: z.string(),
  phrase_text: z.string(),
  timestamp_seconds: z.number(),
  // The spoken END of the phrase, when per-word timing could place it at capture (Epic 12
  // follow-up). Review plays the SAVED PHRASE, not the caption line it sat in, and a card
  // from another video has no transcript to consult - so the end has to travel with the
  // card. Null on cards captured before this field existed, and on line-level captions
  // where per-word timing does not exist; those fall back to the shared span (T-66).
  phrase_end_seconds: z.optional(z.nullable(z.number())),
  created_at: z.string(),
  translation: z.nullable(z.string()),
  translation_status: z.enum(['pending', 'done']),
  translation_lang: z.nullable(z.string()),
  // Spaced-repetition state (Epic 12, DD-24, A-20). Declared OPTIONAL on purpose:
  // an extension built before Epic 12 must keep being able to POST /cards while the
  // new backend is already deployed, so a missing field is not `validation_failed`.
  // Everything downstream reads them through withSrsDefaults(), which is the single
  // normalisation site — so "optional in the schema" never means "optional in the code".
  srs_due_at: z.optional(z.string()),
  srs_interval_days: z.optional(z.number()),
  srs_ease: z.optional(z.number()),
  srs_reps: z.optional(z.number()),
  srs_reviewed_at: z.optional(z.nullable(z.string())),
})

export type Card = z.infer<typeof CardSchema>

/** A card with its SRS fields guaranteed present (what every consumer works with). */
export type CardWithSrs = Card & Required<Pick<Card, 'srs_due_at' | 'srs_interval_days' | 'srs_ease' | 'srs_reps'>> & {
  srs_reviewed_at: string | null
}

/**
 * The one place a card without SRS fields becomes one with them (A-20).
 * A card that predates Epic 12 is due at its own save moment, so an existing
 * collection lands in the queue in the order it was built (DD-24).
 */
export function withSrsDefaults(card: Card): CardWithSrs {
  return {
    ...card,
    srs_due_at: card.srs_due_at ?? card.created_at,
    srs_interval_days: card.srs_interval_days ?? 0,
    // INITIAL_EASE, never MAX_EASE: a pre-Epic-12 card has simply never been rated, so it
    // must start where a freshly captured card starts. Reading the ceiling here would hand
    // every card in an existing collection the ease of a card the learner had repeatedly
    // called easy. This value also matches the `srs_ease` column default in migration 007,
    // so a card defaulted by Postgres and one defaulted here are indistinguishable.
    srs_ease: card.srs_ease ?? INITIAL_EASE,
    srs_reps: card.srs_reps ?? 0,
    srs_reviewed_at: card.srs_reviewed_at ?? null,
  }
}

/** Read the card's scheduling state as the value object the scheduler works with. */
export function toSrsState(card: Card): SrsState {
  const c = withSrsDefaults(card)
  return {
    due_at: c.srs_due_at,
    interval_days: c.srs_interval_days,
    ease: c.srs_ease,
    reps: c.srs_reps,
    reviewed_at: c.srs_reviewed_at,
  }
}

/** Project a scheduling state back onto the card's flat fields. */
export function fromSrsState(state: SrsState): Required<Pick<Card, 'srs_due_at' | 'srs_interval_days' | 'srs_ease' | 'srs_reps'>> & { srs_reviewed_at: string | null } {
  return {
    srs_due_at: state.due_at,
    srs_interval_days: state.interval_days,
    srs_ease: state.ease,
    srs_reps: state.reps,
    srs_reviewed_at: state.reviewed_at,
  }
}

// Body of POST /cards/:id/review (DD-26). `srs_reviewed_at` is required and
// non-nullable here — it is the conflict key the server compares against, so a
// rating that does not carry one cannot be ordered and must be rejected.
//
// Unlike the srs_* fields on CardSchema above, these are tight on purpose. This body is
// written straight into the timestamptz/double-precision columns, and a value Postgres
// cannot cast surfaces as a 503 "storage temporarily unavailable", which the extension
// reads as transient and retries forever. One malformed rating would then wedge the
// outbox, and because hydration only runs once the outbox drains, the user's cards would
// quietly stop arriving from their other devices with nothing shown on screen. Rejecting
// the same value as `validation_failed` (400) makes the client drop it instead (DD-26).
// The bounds come from the scheduler so there is exactly one source of truth.
export const ReviewRequestSchema = z.object({
  // Offsets allowed as well as `Z`: any of these casts cleanly to timestamptz, and the
  // point of the check is to keep unparseable text out of the database, not to dictate
  // which legal ISO spelling a client may use.
  srs_due_at: z.string().check(z.iso.datetime({ offset: true })),
  srs_interval_days: z.number().check(z.gte(0), z.lte(MAX_INTERVAL_DAYS)),
  srs_ease: z.number().check(z.gte(MIN_EASE), z.lte(MAX_EASE)),
  srs_reps: z.int().check(z.gte(0)),
  srs_reviewed_at: z.string().check(z.iso.datetime({ offset: true })),
})

export type ReviewRequest = z.infer<typeof ReviewRequestSchema>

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

// ---------------------------------------------------------------------------
// The bulk-upload SIZE contract, in bytes (DD-41). One definition site, one unit,
// imported by the backend route, by the extension's uploader and by the e2e fake
// backend — so the two sides of the wire cannot disagree about it.
//
// WHY BYTES AND NOT CARDS, because this is the trap the pair exists to close:
// `CardSchema` above puts NO length limit on `phrase_text`, `video_title` or
// `video_url`. So "100 cards" is not a bounded number of bytes — not approximately,
// but in principle. Any cap derived from a measured "realistic card is ~679 bytes"
// encodes an assumption the schema does not enforce, and the first user who saves an
// unusually long caption line re-opens the hole silently. That is exactly how
// DW-147 happened: a 100-card payload (~68 KB measured) against the backend's 16 KB
// global body cap, whose failure then let the sign-in hydrate delete the user's
// local cards.
//
// So the count cap (MAX_BULK_CARDS, a POLICY about how many cards an account may
// push) and the byte caps below (a TRANSPORT bound) are deliberately independent:
// raising the free tier can no longer re-open this defect at all.
// ---------------------------------------------------------------------------

/**
 * Most a `POST /cards/bulk` request body may be. Enforced by that route's OWN
 * `bodyLimit` — the route is the second exact-path opt-out from the backend's
 * global 16 KB cap, beside `/webhooks/stripe` (DD-41).
 *
 * 256 KB is ~4x a realistic 100-card payload and a quarter of the webhook's
 * existing 1 MB bound: generous without being unbounded.
 */
export const MAX_BULK_BODY_BYTES = 256 * 1024

/**
 * Most the CLIENT may put in one bulk request. Strictly less than
 * `MAX_BULK_BODY_BYTES`, so a chunk packed against this budget can never be a
 * request the endpoint refuses (DD-41).
 *
 * 128 KB leaves comfortable headroom for the JSON envelope and keeps a normal
 * first sign-in of up to 100 realistic cards a SINGLE request, exactly as before —
 * chunking only engages for atypically large cards.
 */
export const BULK_CHUNK_BUDGET_BYTES = 128 * 1024

// Bulk upload payload for POST /cards/bulk (Story 3.5, first-sign-in merge). An array of
// Cards capped at MAX_BULK_CARDS — an over-cap or abusive payload is rejected as
// validation_failed before the service ever runs (AC9). The byte bound is a SEPARATE
// check (MAX_BULK_BODY_BYTES above), because this one cannot express it: see the note.
export const BulkCardsRequestSchema = z.array(CardSchema).check(z.maxLength(MAX_BULK_CARDS))

export type BulkCardsRequest = z.infer<typeof BulkCardsRequestSchema>
