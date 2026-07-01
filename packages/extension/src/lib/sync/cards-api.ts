// Authenticated cards API client (DD §4.9). Mirrors request-translation.ts:
// pure injectable deps (fetch + baseUrl); no direct network imports.
// No token refresh on 401 — that's Story 3.6 (AC12).
import { CardSchema } from '@say-again/shared'
import type { Card } from '@say-again/shared'

export interface CardApiDeps {
  fetch: typeof globalThis.fetch
  baseUrl: string
}

export type CardApiErrorCode =
  | 'network_error'
  | 'unauthenticated'
  | 'service_unavailable'
  | 'validation_failed'
  | 'not_found'
  | 'internal'

export type CardApiResult = { ok: true } | { ok: false; code: CardApiErrorCode }

// Exported so merge-api.ts (Story 3.5) reuses the same error mapping.
export function parseErrorCode(json: unknown): CardApiErrorCode {
  const code = (json as { error?: { code?: string } })?.error?.code
  if (
    code === 'unauthenticated' ||
    code === 'service_unavailable' ||
    code === 'validation_failed' ||
    code === 'not_found'
  ) {
    return code
  }
  return 'internal'
}

export async function postCard(
  deps: CardApiDeps,
  token: string,
  card: Card,
): Promise<CardApiResult> {
  try {
    const res = await deps.fetch(`${deps.baseUrl}/cards`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(card),
    })
    if (res.ok) return { ok: true }
    return { ok: false, code: parseErrorCode(await res.json().catch(() => ({}))) }
  } catch {
    return { ok: false, code: 'network_error' }
  }
}

export async function deleteCard(
  deps: CardApiDeps,
  token: string,
  id: string,
): Promise<CardApiResult> {
  try {
    const res = await deps.fetch(`${deps.baseUrl}/cards/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    })
    if (res.ok) return { ok: true }
    return { ok: false, code: parseErrorCode(await res.json().catch(() => ({}))) }
  } catch {
    return { ok: false, code: 'network_error' }
  }
}

export async function listCards(
  deps: CardApiDeps,
  token: string,
): Promise<Card[] | null> {
  try {
    const res = await deps.fetch(`${deps.baseUrl}/cards`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` },
    })
    if (!res.ok) return null
    const json: unknown = await res.json()
    // Validate the response array against the shared schema; drop malformed items.
    if (!Array.isArray(json)) return null
    const results = json.map((item) => CardSchema.safeParse(item))
    const invalidCount = results.filter((r) => !r.success).length
    if (invalidCount > 0) {
      console.warn(`[SayAgain] listCards: ${invalidCount} item(s) failed schema — skipping hydration`)
      return null
    }
    return results.map((r) => (r as { success: true; data: Card }).data)
  } catch {
    return null
  }
}
