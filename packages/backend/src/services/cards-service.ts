// CardsService: vendor-agnostic user-scoped orchestration (DD §5.1).
// Mirrors translation-service.ts: depends on CardsRepository interface only;
// maps store errors to serviceUnavailable (AC10); userId always first arg (AC8/AC9).
import type { Card } from '@say-again/shared'
import type { CardsRepository } from '../providers/cards-repository.js'
import { serviceUnavailable } from './errors.js'

export interface CardsService {
  list(userId: string): Promise<Card[]>
  create(userId: string, card: Card): Promise<void>
  bulkCreate(userId: string, cards: Card[]): Promise<void>
  delete(userId: string, id: string): Promise<void>
}

export interface CardsServiceDeps {
  repository: CardsRepository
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
