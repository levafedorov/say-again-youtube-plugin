// GET/POST/DELETE /cards routes (DD §5.3, AC 2, 3, 7, 8, 9).
// All routes requireAuth-gated — userId from c.get('userId'), never from body (AC9).
// Mirrors auth.ts structure: parseJson, safeParse, validationFailed.
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import {
  CardSchema,
  BulkCardsRequestSchema,
  ReviewRequestSchema,
  MAX_BULK_BODY_BYTES,
  MAX_BULK_CARDS,
} from '@say-again/shared'
import { validationFailed } from '../../services/errors.js'
import { parseJson, formatIssues } from '../request-validation.js'
import type { CardsService } from '../../services/cards-service.js'
import type { AuthVariables, RequireAuth } from '../middleware/require-auth.js'
import type { RateLimiter, RateLimitPolicy } from '../middleware/rate-limit.js'
import type { MiddlewareHandler } from 'hono'

// POST /cards/bulk is authenticated, so the signed-in caller is the real gate; this
// bound exists because the SAME change that makes this route useful also makes it
// 16x fatter than every other route (256 KB instead of the global 16 KB), and a
// change that widens a surface bounds it in the same change (DD-41 / B8).
//
// The numbers are chosen so a legitimate merge is NEVER throttled. One sign-in sends
// at most MAX_BULK_CARDS cards; the client packs them into chunks of
// BULK_CHUNK_BUDGET_BYTES. What that buys differs by case, and the two cases are worth
// keeping apart so nobody re-derives them wrongly:
//
// - A REAL first sign-in is ONE request (DD-41: 100 realistic cards are ~68 KB, well
//   inside a single chunk). That upload and a retry of it cost 2 of the limit, so the
//   path a user actually walks has enormous room to spare.
// - The ABSOLUTE WORST CASE — every card its own chunk — is MAX_BULK_CARDS requests.
//   It fits the window once, and only once: an immediate retry of a hundred-chunk
//   upload is refused partway through, and waits for the window to roll.
//
// The limit is deliberately NOT raised to cover a retry of that worst case, because
// the worst case is unreachable in practice: for every card to need its own chunk,
// each card's JSON would have to exceed half of BULK_CHUNK_BUDGET_BYTES — a phrase of
// tens of kilobytes — and YouTube captions do not produce phrases that size (DD-41).
// Buying an unreachable scenario would widen the fattest path in the API, which is
// the exact thing this bound exists to narrow.
//
// The window still bounds that widened path to a few tens of megabytes per client
// per window.
export const BULK_CARDS_RATE_LIMIT: RateLimitPolicy = {
  limit: MAX_BULK_CARDS + 20,
  windowMs: 5 * 60_000,
}

export function createCardsRoute(
  service: CardsService,
  requireAuth: RequireAuth,
  rateLimit?: RateLimiter,
) {
  const route = new Hono<{ Variables: AuthVariables }>()

  // Same shape as the Stripe webhook route: an absent limiter (unit tests) means the
  // route runs unthrottled exactly as before, and index.ts injects a real one.
  const passthrough: MiddlewareHandler = async (_c, next) => { await next() }
  const bulkRateLimit: MiddlewareHandler = rateLimit
    ? rateLimit.middleware('cards-bulk', BULK_CARDS_RATE_LIMIT)
    : passthrough

  // This route is EXEMPT from app.ts's global 16 KB cap (DD-41) and carries its own,
  // still-bounded one. An over-cap body is mapped to `validation_failed` (400)
  // through the single onError seam — the same shape /webhooks/stripe already has,
  // so a client sees one error envelope whatever refused it.
  const bulkBodyLimit = bodyLimit({
    maxSize: MAX_BULK_BODY_BYTES,
    onError: () => {
      throw validationFailed('Request body is too large.')
    },
  })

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
  //
  // Middleware order is deliberate: the rate limiter runs BEFORE the body is read,
  // so a throttled caller costs us nothing but a counter increment — reading a
  // 256 KB body and then refusing it would make the limiter itself the amplifier.
  //
  // And it is mounted HERE, on this one handler, never as `route.use('/*', …)`. The
  // router-wide version is one line shorter and looks tidier, and it would give the
  // ordinary single-card save the BULK policy: someone saving phrases steadily through
  // an episode would start getting refusals past ~120 in five minutes, with each card
  // kept locally, never reaching the cloud, and the panel footer saying "Server
  // problem" until the window rolls. Two tests in
  // `cards-bulk-capacity.acceptance.test.ts` fire 200 sequential `POST /cards` and
  // `GET /cards` on a frozen clock and expect every one to pass, so that move goes red
  // instead of shipping.
  route.post('/bulk', bulkRateLimit, bulkBodyLimit, async (c) => {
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
