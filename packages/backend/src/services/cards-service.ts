// CardsService: vendor-agnostic user-scoped orchestration (DD §5.1).
// Mirrors translation-service.ts: depends on CardsRepository interface only;
// maps store errors to serviceUnavailable (AC10); userId always first arg (AC8/AC9).
import type { Card, ReviewRequest } from '@say-again/shared'
import type { CardsRepository } from '../providers/cards-repository.js'
import type { ProfilesService } from './profiles-service.js'
import { limitReached, serviceUnavailable } from './errors.js'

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
  logger?: Pick<Console, 'error'>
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
      const { card_limit } = await deps.profilesService.getProfile(userId)
      if (card_limit !== null) {
        let atOrOverLimit: boolean
        try {
          const count = await deps.repository.countByUser(userId)
          // Only pay for the membership probe when at/over the cap. A re-save of an
          // already-stored card is a PK-conflict no-op UPDATE (Story 3.4), not a new
          // row — allow it so idempotency holds even at exactly the limit (AC13).
          atOrOverLimit =
            count >= card_limit && !(await deps.repository.existsForUser(userId, card.id))
        } catch (err) {
          // A transient failure of the limit precheck itself is a store outage → 503,
          // NOT a limit rejection.
          logger.error('[cards] create: limit precheck failed', err)
          throw serviceUnavailable('Card storage is temporarily unavailable.', err)
        }
        // Thrown OUTSIDE the try/catch so this deliberate domain error surfaces as
        // 403, never swallowed into the 503 store-error wrapper.
        if (atOrOverLimit) throw limitReached()
      }

      try {
        await deps.repository.create(userId, card)
      } catch (err) {
        logger.error('[cards] create failed', err)
        throw serviceUnavailable('Card storage is temporarily unavailable.', err)
      }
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
        await deps.repository.bulkCreate(userId, toInsert)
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
