// Last-write-wins merge of SRS state during hydration (DD-24, AC-92).
//
// Pure and dependency-free so it can be unit-tested exhaustively; the repository
// calls it inside its write chain (cards-repository.mergeFromCloud).
import { withSrsDefaults, type Card } from '@say-again/shared'

/** `null` (never reviewed) loses to any real timestamp; otherwise plain ISO ordering. */
function isNewer(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a) return false
  if (!b) return true
  return a > b
}

/**
 * The cloud decides WHICH cards exist and every non-SRS field on them; the newer
 * rating decides the SRS fields.
 *
 * Deliberately keeps cloud membership: a card the cloud does not have disappears
 * locally, exactly as the previous `setAll(cloud)` behaved (align-on-403 relies on
 * this). Only the schedule of a card present on both sides is contested.
 */
export function mergeSrsState(local: Card[], cloud: Card[]): Card[] {
  const localById = new Map(local.map((c) => [c.id, c]))
  return cloud.map((cloudCard) => {
    const localCard = localById.get(cloudCard.id)
    if (!localCard) return withSrsDefaults(cloudCard)
    const l = withSrsDefaults(localCard)
    const c = withSrsDefaults(cloudCard)
    if (!isNewer(l.srs_reviewed_at, c.srs_reviewed_at)) return c
    return {
      ...c,
      srs_due_at: l.srs_due_at,
      srs_interval_days: l.srs_interval_days,
      srs_ease: l.srs_ease,
      srs_reps: l.srs_reps,
      srs_reviewed_at: l.srs_reviewed_at,
    }
  })
}
