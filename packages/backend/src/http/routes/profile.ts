// /profile routes.
// POST /merge (Story 3.5) — the non-destructive fill-null settings merge for
// first sign-in. GET / and PATCH / (Story 3.7) — the conventional down/up-sync:
// GET reads the profile (settings + subscription + derived card_limit), PATCH
// overwrites ONLY the mutable settings (one route = one meaning; PATCH is not
// the merge). All requireAuth-gated — userId from c.get('userId'), never the
// body (AC6/AC9). Mirrors cards.ts structure.
import { Hono } from 'hono'
import { ProfileMergeRequestSchema, ProfileUpdateRequestSchema } from '@say-again/shared'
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

  // GET /profile — down-sync (AC1/AC6): settings + subscription + derived
  // card_limit, scoped to the authed caller.
  route.get('/', async (c) => {
    const userId = c.get('userId') as string
    const profile = await service.getProfile(userId)
    return c.json(profile)
  })

  // PATCH /profile — up-sync (AC3/AC5/AC6/AC11): overwrite ONLY the mutable
  // settings. The schema has no subscription_status field, so a body carrying
  // it is silently stripped by safeParse — the client can never write it.
  route.patch('/', async (c) => {
    const userId = c.get('userId') as string
    const raw = await parseJson(c)
    const parsed = ProfileUpdateRequestSchema.safeParse(raw)
    if (!parsed.success) {
      throw validationFailed(formatIssues(parsed.error.issues as ZodIssue[]))
    }
    await service.updateProfile(userId, parsed.data)
    return c.json({ ok: true })
  })

  return route
}
