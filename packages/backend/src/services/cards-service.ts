// CardsService: vendor-agnostic user-scoped orchestration (DD §5.1).
// Mirrors translation-service.ts: depends on CardsRepository interface only;
// maps store errors to serviceUnavailable (AC10); userId always first arg (AC8/AC9).
import type { Card } from '@say-again/shared'
import type { CardsRepository } from '../providers/cards-repository.js'
import type { ProfilesService } from './profiles-service.js'
import { limitReached, serviceUnavailable } from './errors.js'

export interface CardsService {
  list(userId: string): Promise<Card[]>
  create(userId: string, card: Card): Promise<void>
  bulkCreate(userId: string, cards: Card[]): Promise<void>
  delete(userId: string, id: string): Promise<void>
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
      try {
        await deps.repository.bulkCreate(userId, cards)
      } catch (err) {
        logger.error('[cards] bulkCreate failed', err)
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
