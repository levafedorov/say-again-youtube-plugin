// CardsService: vendor-agnostic user-scoped orchestration (DD §5.1).
// Mirrors translation-service.ts: depends on CardsRepository interface only;
// maps store errors to serviceUnavailable (AC10); userId always first arg (AC8/AC9).
import type { Card, ReviewRequest } from '@say-again/shared'
import type { CardsRepository } from '../providers/cards-repository.js'
import type { ProfilesService } from './profiles-service.js'
import { limitReached, serviceUnavailable, validationFailed } from './errors.js'

// Postgres SQLSTATE class 22 is "data exception": the statement was fine, the VALUE the
// caller supplied was not storable in that column — an unreadable timestamp (22007), a
// number outside the column's range (22003), a string that is not a valid uuid/integer
// (22P02). Mirrors profiles-service.ts's isMissingRowError: branch on the stable `code`,
// never on the message text (PostgREST passes the SQLSTATE through verbatim).
//
// This class must NOT become service_unavailable. A 503 tells the extension "transient,
// try again", so a permanently-unstorable value would be retried forever; and because
// runSyncPass only hydrates once the outbox is FULLY drained, that one stuck operation
// silently stops the whole account's cards from syncing down from its other devices.
// Nothing in class 22 can ever succeed on a retry, so it is a client-side error (400).
function isUnstorableValueError(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code
  return typeof code === 'string' && code.startsWith('22')
}

export interface CardsService {
  list(userId: string): Promise<Card[]>
  create(userId: string, card: Card): Promise<void>
  bulkCreate(userId: string, cards: Card[]): Promise<void>
  delete(userId: string, id: string): Promise<void>
  review(userId: string, id: string, state: ReviewRequest): Promise<void>
}

export interface CardsServiceDeps {
  repository: CardsRepository
  // Story 4.2 (AC5/AC13): reused to read the caller's DERIVED card_limit so the
  // `active → unlimited` rule stays single-sourced in ProfilesService.getProfile —
  // the backstop never re-hardcodes 100. Mirrors index.ts where subscriptionService
  // reuses the same profilesRepository (one write path / one limit source).
  profilesService: ProfilesService
  // `info` as well as `error`, because one thing worth tracing on this path is NOT a
  // failure: a bulk upload storing fewer rows than it offered. A pro account signing in on
  // a second browser re-uploads a list that is already entirely in the cloud, the database
  // correctly stores 0, and logging that at error level would put a routine event into the
  // stream people read for problems — which teaches them not to read it.
  logger?: Pick<Console, 'error' | 'info'>
}

// Natural key that uniquely identifies a card independent of its random client id
// (matches the DB's CARDS_NATURAL_KEY dedup): a re-saved phrase shares this key but
// not the id, so two cards with the same key are the same card.
function cardNaturalKey(card: Card): string {
  return `${card.platform}:${card.video_id}:${card.timestamp_seconds}:${card.phrase_text}`
}

// Pick which incoming cards a bulk upload may store so a free/anon account never
// exceeds its card_limit (2026-07-22 fix — the single create() enforces the cap, but
// bulk previously inserted the whole payload, so a sign-in merge could push a free
// account past 100 = existing cloud cards + incoming local). Existing cloud cards are
// kept untouched; an incoming card already stored (same natural key) doesn't consume a
// slot; the remaining free slots are filled with the NEWEST incoming cards by
// created_at (Lev's 2026-07-22 policy — the most recent captures survive). Pure.
export function selectBulkCardsWithinLimit(
  existing: Card[],
  incoming: Card[],
  cardLimit: number,
): Card[] {
  const remaining = Math.max(0, cardLimit - existing.length)
  if (remaining === 0) return []

  const existingKeys = new Set(existing.map(cardNaturalKey))

  // Genuinely-new incoming cards, de-duplicated within the payload by natural key so a
  // repeated phrase can't claim two slots.
  const newByKey = new Map<string, Card>()
  for (const card of incoming) {
    const key = cardNaturalKey(card)
    if (existingKeys.has(key)) continue
    if (!newByKey.has(key)) newByKey.set(key, card)
  }

  // Keep the newest by created_at (ISO strings sort lexically); ties keep first-seen.
  return [...newByKey.values()]
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, remaining)
}

export function createCardsService(deps: CardsServiceDeps): CardsService {
  const logger = deps.logger ?? console

  return {
    async list(userId) {
      try {
        return await deps.repository.listByUser(userId)
      } catch (err) {
        logger.error('[cards] list failed', err)
        throw serviceUnavailable('Card storage is temporarily unavailable.', err)
      }
    },

    async create(userId, card) {
      // Server-side card-limit backstop (Story 4.2, AC5/AC13), independent of the
      // client pre-check. getProfile derives card_limit (`active` → null/unlimited),
      // and already throws typed DomainErrors (not_found/service_unavailable) that
      // must propagate as-is — so it stays OUTSIDE the store-error try/catch below.
      // This service still owns WHAT the limit is; since DD-28 the database owns
      // THAT it holds.
      const { card_limit } = await deps.profilesService.getProfile(userId)

      // One call: the count, the decision and the write happen together, inside one
      // transaction holding a per-user lock (DD-28, DW-50). There is deliberately no
      // count-then-insert here any more — the backend runs on more than one Cloud Run
      // instance, so a check performed in Node and trusted a moment later was not a limit
      // at all: N parallel saves from an account at 99 all read 99 and all succeeded.
      let outcome: 'stored' | 'limit_reached'
      try {
        outcome = await deps.repository.createWithinLimit(userId, card, card_limit)
      } catch (err) {
        // Only a genuine store failure lands here. A refusal is a RETURN VALUE, not an
        // error, precisely so it can never be mistaken for an outage and answered 503 —
        // which the client's outbox would retry forever.
        logger.error('[cards] create failed', err)
        throw serviceUnavailable('Card storage is temporarily unavailable.', err)
      }

      // Thrown OUTSIDE the try/catch so this deliberate domain error surfaces as
      // 403, never swallowed into the 503 store-error wrapper.
      if (outcome === 'limit_reached') throw limitReached()
    },

    async bulkCreate(userId, cards) {
      // Server-side card-limit backstop on the bulk path too (2026-07-22 fix). The
      // single create() enforces the free/anon 100-card cap, but bulk previously
      // inserted the whole payload — so a sign-in merge could push a free account past
      // the cap (existing cloud cards + incoming local). getProfile derives card_limit
      // (`active` → null/unlimited) and throws typed DomainErrors that must propagate
      // as-is, so it stays OUTSIDE the store try/catch below (mirrors create()).
      const { card_limit } = await deps.profilesService.getProfile(userId)

      let toInsert = cards
      if (card_limit !== null) {
        let existing: Card[]
        try {
          existing = await deps.repository.listByUser(userId)
        } catch (err) {
          // A transient failure of the limit precheck itself is a store outage → 503,
          // NOT a silent partial upload.
          logger.error('[cards] bulkCreate: limit precheck failed', err)
          throw serviceUnavailable('Card storage is temporarily unavailable.', err)
        }
        // Trim to the account's remaining free slots, keeping the newest incoming cards.
        toInsert = selectBulkCardsWithinLimit(existing, cards, card_limit)
      }

      try {
        // The POLICY — which incoming cards deserve the free slots — stays above, in
        // TypeScript, as its single definition site. The database enforces only the COUNT,
        // and does it in the same transaction as the write, under a per-user lock (DD-28,
        // DW-50): two bulk uploads racing could previously roughly double the cap, because
        // both read the same "existing" list before either had inserted.
        //
        // The returned number is how many rows were actually written, which may be fewer
        // than `toInsert` if another device took the remaining slots in between. There is no
        // partial-success channel on POST /cards/bulk and none is added — the client learns
        // the real state at the next hydration, which is how the trimmed-in-TypeScript case
        // has always behaved (T-48). So the count is logged, not returned.
        const stored = await deps.repository.bulkCreateWithinLimit(userId, toInsert, card_limit)
        if (stored < toInsert.length) {
          // INFO, not error — this is a normal outcome, and the commonest cause is the most
          // innocent one: a pro account (card_limit null, so nothing is trimmed above)
          // re-uploading on a second browser a list the cloud already holds in full, which
          // stores 0 of N and is exactly right. The other causes are a re-run and the cap
          // filling under the lock. Kept as a trace because "how many actually landed" is
          // otherwise invisible — the caller still gets a plain success either way.
          logger.info(
            `[cards] bulkCreate: stored ${stored} of ${toInsert.length} offered cards (already present, or the card limit filled under the lock)`,
          )
        }
      } catch (err) {
        logger.error('[cards] bulkCreate failed', err)
        throw serviceUnavailable('Card storage is temporarily unavailable.', err)
      }
    },

    async review(userId, id, state) {
      // Deliberately NO limit precheck: rating an existing card creates nothing, so
      // a full free account must still be able to review (FR40). A card that is gone
      // (or a rating older than the stored one) updates zero rows — that is success,
      // not `not_found`: throwing would wedge the op in the client's outbox forever.
      try {
        await deps.repository.applyReview(userId, id, state)
      } catch (err) {
        // Two DISTINCT error classes, same as billing-service.ts's store-read vs
        // never-subscribed split. A value the store cannot accept at all is PERMANENT, and
        // ReviewRequestSchema cannot be the only defence against it: the card id comes from
        // the URL, so no body schema ever sees it (a non-uuid id → 22P02), and a rep count
        // can be a perfectly valid JSON integer that still overflows the `integer` column
        // (→ 22003). The schema validates the request's shape; only Postgres knows what
        // actually fits in a column. Reporting that as 503 would have the client retry it
        // forever and, via the drain-before-hydrate gate, stall the account's whole
        // down-sync. It is the request that is wrong, so it is a 400.
        if (isUnstorableValueError(err)) {
          logger.error('[cards] review: rejected an unstorable rating value', err)
          throw validationFailed(
            'This rating contains a value the card store cannot accept.',
            err,
          )
        }
        logger.error('[cards] review failed', err)
        throw serviceUnavailable('Card storage is temporarily unavailable.', err)
      }
    },

    async delete(userId, id) {
      try {
        await deps.repository.deleteByUser(userId, id)
      } catch (err) {
        logger.error('[cards] delete failed', err)
        throw serviceUnavailable('Card storage is temporarily unavailable.', err)
      }
    },
  }
}
