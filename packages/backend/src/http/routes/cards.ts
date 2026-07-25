// GET/POST/DELETE /cards routes (DD §5.3, AC 2, 3, 7, 8, 9).
// All routes requireAuth-gated — userId from c.get('userId'), never from body (AC9).
// Mirrors auth.ts structure: parseJson, safeParse, validationFailed.
import { Hono } from 'hono'
import { CardSchema, BulkCardsRequestSchema, ReviewRequestSchema } from '@say-again/shared'
import { validationFailed } from '../../services/errors.js'
import type { CardsService } from '../../services/cards-service.js'
import type { MiddlewareHandler } from 'hono'

interface ZodIssue {
  path: PropertyKey[]
  message: string
}

function formatIssues(issues: ZodIssue[]): string {
  return issues
    .map((issue) => {
      const field = issue.path.length > 0 ? issue.path.join('.') : 'body'
      return `${field}: ${issue.message}`
    })
    .join('; ')
}

async function parseJson(c: { req: { json(): Promise<unknown> } }): Promise<unknown> {
  try {
    return await c.req.json()
  } catch {
    throw validationFailed('Request body must be valid JSON.')
  }
}

type Variables = { userId: string }

export function createCardsRoute(
  service: CardsService,
  requireAuth: MiddlewareHandler,
) {
  const route = new Hono<{ Variables: Variables }>()

  // Apply requireAuth to all routes in this group (AC9).
  route.use('/*', requireAuth)

  route.get('/', async (c) => {
    const userId = c.get('userId') as string
    const cards = await service.list(userId)
    return c.json(cards)
  })

  route.post('/', async (c) => {
    const userId = c.get('userId') as string
    const raw = await parseJson(c)
    const parsed = CardSchema.safeParse(raw)
    if (!parsed.success) {
      throw validationFailed(formatIssues(parsed.error.issues as ZodIssue[]))
    }
    await service.create(userId, parsed.data)
    return c.json({ ok: true })
  })

  // POST /cards/bulk — first-sign-in bulk upload (Story 3.5, AC 2/3/7/8/9).
  // Distinct POST path from `/` (single create); `/:id` is DELETE-only, so no
  // route collision. userId comes from auth, never the body (AC9).
  route.post('/bulk', async (c) => {
    const userId = c.get('userId') as string
    const raw = await parseJson(c)
    const parsed = BulkCardsRequestSchema.safeParse(raw)
    if (!parsed.success) {
      throw validationFailed(formatIssues(parsed.error.issues as ZodIssue[]))
    }
    await service.bulkCreate(userId, parsed.data)
    return c.json({ ok: true })
  })

  // POST /cards/:id/review — record one rating's SRS state (Epic 12, DD-24, FR38).
  // Distinct from POST '/' and POST '/bulk'; `/:id` is otherwise DELETE-only, so no
  // route collision. userId comes from auth, never the body (AC9).
  route.post('/:id/review', async (c) => {
    const userId = c.get('userId') as string
    const raw = await parseJson(c)
    const parsed = ReviewRequestSchema.safeParse(raw)
    if (!parsed.success) {
      throw validationFailed(formatIssues(parsed.error.issues as ZodIssue[]))
    }
    await service.review(userId, c.req.param('id'), parsed.data)
    return c.json({ ok: true })
  })

  route.delete('/:id', async (c) => {
    const userId = c.get('userId') as string
    await service.delete(userId, c.req.param('id'))
    return c.json({ ok: true })
  })

  return route
}
