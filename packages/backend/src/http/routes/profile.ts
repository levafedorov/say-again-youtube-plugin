// POST /profile/merge route (Story 3.5, AC 5, 8, 9, 10).
// The dedicated non-destructive fill-null settings merge for first sign-in —
// NOT the conventional overwrite PATCH /profile (that + GET /profile are Story
// 3.7's clean slate; one route = one meaning). requireAuth-gated — userId from
// c.get('userId'), never from the body (AC9). Mirrors cards.ts structure.
import { Hono } from 'hono'
import { ProfileMergeRequestSchema } from '@say-again/shared'
import { validationFailed } from '../../services/errors.js'
import type { ProfilesService } from '../../services/profiles-service.js'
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

export function createProfileRoute(
  service: ProfilesService,
  requireAuth: MiddlewareHandler,
) {
  const route = new Hono<{ Variables: Variables }>()

  // Apply requireAuth to all routes in this group (AC9).
  route.use('/*', requireAuth)

  route.post('/merge', async (c) => {
    const userId = c.get('userId') as string
    const raw = await parseJson(c)
    const parsed = ProfileMergeRequestSchema.safeParse(raw)
    if (!parsed.success) {
      throw validationFailed(formatIssues(parsed.error.issues as ZodIssue[]))
    }
    await service.mergeSettings(userId, parsed.data)
    return c.json({ ok: true })
  })

  return route
}
