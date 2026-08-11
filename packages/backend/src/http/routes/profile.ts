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
import { parseJson, formatIssues } from '../request-validation.js'
import type { ProfilesService } from '../../services/profiles-service.js'
import type { AuthVariables, RequireAuth } from '../middleware/require-auth.js'

export function createProfileRoute(
  service: ProfilesService,
  requireAuth: RequireAuth,
) {
  const route = new Hono<{ Variables: AuthVariables }>()

  // Apply requireAuth to all routes in this group (AC9).
  route.use('/*', requireAuth)

  route.post('/merge', async (c) => {
    const userId = c.get('userId')
    const raw = await parseJson(c)
    const parsed = ProfileMergeRequestSchema.safeParse(raw)
    if (!parsed.success) {
      throw validationFailed(formatIssues(parsed.error.issues))
    }
    await service.mergeSettings(userId, parsed.data)
    return c.json({ ok: true })
  })

  // GET /profile — down-sync (AC1/AC6): settings + subscription + derived
  // card_limit, scoped to the authed caller.
  route.get('/', async (c) => {
    const userId = c.get('userId')
    const profile = await service.getProfile(userId)
    return c.json(profile)
  })

  // PATCH /profile — up-sync (AC3/AC5/AC6/AC11): overwrite ONLY the mutable
  // settings. The schema has no subscription_status field, so a body carrying
  // it is silently stripped by safeParse — the client can never write it.
  route.patch('/', async (c) => {
    const userId = c.get('userId')
    const raw = await parseJson(c)
    const parsed = ProfileUpdateRequestSchema.safeParse(raw)
    if (!parsed.success) {
      throw validationFailed(formatIssues(parsed.error.issues))
    }
    await service.updateProfile(userId, parsed.data)
    return c.json({ ok: true })
  })

  return route
}
