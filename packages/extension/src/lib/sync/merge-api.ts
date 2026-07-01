// Authenticated merge API client (Story 3.5, DD §4.9). Mirrors cards-api.ts:
// pure injectable deps (fetch + baseUrl); no direct network imports. Reuses the
// CardApiResult shape + parseErrorCode from cards-api.ts. NO token refresh on
// 401 — that's Story 3.6 (AC12); a 401/503/network result leaves the merge
// un-marked so it retries on a later sign-in/wake-up.
import type { Card } from '@say-again/shared'
import type { Settings } from '../storage/settings'
import { parseErrorCode, type CardApiDeps, type CardApiResult } from './cards-api'

// POST /cards/bulk — bulk-upload the full local card set (AC1/AC2/AC3).
export async function bulkUploadCards(
  deps: CardApiDeps,
  token: string,
  cards: Card[],
): Promise<CardApiResult> {
  try {
    const res = await deps.fetch(`${deps.baseUrl}/cards/bulk`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(cards),
    })
    if (res.ok) return { ok: true }
    return { ok: false, code: parseErrorCode(await res.json().catch(() => ({}))) }
  } catch {
    return { ok: false, code: 'network_error' }
  }
}

// POST /profile/merge — non-destructive fill-null settings merge (AC5). Sends
// the local settings; the backend COALESCE keeps any already-set cloud value.
export async function mergeProfileSettings(
  deps: CardApiDeps,
  token: string,
  settings: Settings,
): Promise<CardApiResult> {
  try {
    const res = await deps.fetch(`${deps.baseUrl}/profile/merge`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        native_language: settings.native_language,
        hover_to_pause: settings.hover_to_pause,
      }),
    })
    if (res.ok) return { ok: true }
    return { ok: false, code: parseErrorCode(await res.json().catch(() => ({}))) }
  } catch {
    return { ok: false, code: 'network_error' }
  }
}
