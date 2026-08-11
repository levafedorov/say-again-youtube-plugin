// GET/POST/DELETE /cards routes (DD §5.3, AC 2, 3, 7, 8, 9).
// All routes requireAuth-gated — userId from c.get('userId'), never from body (AC9).
// Mirrors auth.ts structure: parseJson, safeParse, validationFailed.
import { Hono } from 'hono'
import { CardSchema, BulkCardsRequestSchema, ReviewRequestSchema } from '@say-again/shared'
import { validationFailed } from '../../services/errors.js'
import { parseJson, formatIssues } from '../request-validation.js'
import type { CardsService } from '../../services/cards-service.js'
import type { AuthVariables, RequireAuth } from '../middleware/require-auth.js'

export function createCardsRoute(
  service: CardsService,
  requireAuth: RequireAuth,
) {
  const route = new Hono<{ Variables: AuthVariables }>()

  // Apply requireAuth to all routes in this group (AC9).
  route.use('/*', requireAuth)

  route.get('/', async (c) => {
    const userId = c.get('userId')
    const cards = await service.list(userId)
    return c.json(cards)
  })

  route.post('/', async (c) => {
    const userId = c.get('userId')
    const raw = await parseJson(c)
    const parsed = CardSchema.safeParse(raw)
    if (!parsed.success) {
      throw validationFailed(formatIssues(parsed.error.issues))
    }
    await service.create(userId, parsed.data)
    return c.json({ ok: true })
  })

  // POST /cards/bulk — first-sign-in bulk upload (Story 3.5, AC 2/3/7/8/9).
  // Distinct POST path from `/` (single create); `/:id` is DELETE-only, so no
  // route collision. userId comes from auth, never the body (AC9).
  route.post('/bulk', async (c) => {
    const userId = c.get('userId')
    const raw = await parseJson(c)
    const parsed = BulkCardsRequestSchema.safeParse(raw)
    if (!parsed.success) {
      throw validationFailed(formatIssues(parsed.error.issues))
    }
    await service.bulkCreate(userId, parsed.data)
    return c.json({ ok: true })
  })

  // POST /cards/:id/review — record one rating's SRS state (Epic 12, DD-26, FR40).
  // Distinct from POST '/' and POST '/bulk'; `/:id` is otherwise DELETE-only, so no
  // route collision. userId comes from auth, never the body (AC9).
  route.post('/:id/review', async (c) => {
    const userId = c.get('userId')
    const raw = await parseJson(c)
    const parsed = ReviewRequestSchema.safeParse(raw)
    if (!parsed.success) {
      throw validationFailed(formatIssues(parsed.error.issues))
    }
    await service.review(userId, c.req.param('id'), parsed.data)
    return c.json({ ok: true })
  })

  route.delete('/:id', async (c) => {
    const userId = c.get('userId')
    await service.delete(userId, c.req.param('id'))
    return c.json({ ok: true })
  })

  return route
}
