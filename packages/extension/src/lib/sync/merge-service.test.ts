import { describe, it, expect, vi } from 'vitest'
import { runMerge } from './merge-service'
import type { MergeDeps } from './merge-service'
import type { AuthSession, Card } from '@say-again/shared'
import type { Settings } from '../storage/settings'

const SESSION: AuthSession = {
  accessToken: 'access-tok',
  refreshToken: 'refresh-tok',
  expiresAt: 9999999999,
  user: { id: 'user-123', email: 'u@example.com' },
}

const SETTINGS: Settings = { hover_to_pause: true, native_language: 'ru' }

function makeCard(i: number): Card {
  return {
    id: `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, '0')}`,
    platform: 'youtube',
    video_id: 'v1',
    video_title: 'V',
    video_url: 'https://youtube.com/v1',
    phrase_text: `phrase ${i}`,
    timestamp_seconds: i,
    created_at: '2026-01-01T00:00:00.000Z',
    translation: null,
    translation_status: 'pending',
    translation_lang: null,
  }
}

function makeDeps(overrides: Partial<MergeDeps> = {}): MergeDeps {
  return {
    getSession: vi.fn(async () => SESSION),
    hasMerged: vi.fn(async () => false),
    markMerged: vi.fn(async () => {}),
    getLocalCards: vi.fn(async () => [makeCard(1), makeCard(2)]),
    getLocalSettings: vi.fn(async () => SETTINGS),
    bulkUploadCards: vi.fn(async () => ({ ok: true }) as const),
    mergeProfileSettings: vi.fn(async () => ({ ok: true }) as const),
    // DD-41: the durable "cards not in the cloud yet" flag the upload block maintains.
    setUploadPending: vi.fn(async () => {}),
    // …and the separate "an attempt was actually refused" flag the footer reads (B4).
    markUploadFailed: vi.fn(async () => {}),
    clearUploadPending: vi.fn(async () => {}),
    ...overrides,
  }
}

describe('runMerge', () => {
  it('inactive when there is no session (defensive)', async () => {
    const deps = makeDeps({ getSession: vi.fn(async () => null) })
    expect(await runMerge(deps)).toEqual({ status: 'inactive' })
    expect(deps.bulkUploadCards).not.toHaveBeenCalled()
    expect(deps.markMerged).not.toHaveBeenCalled()
  })

  it('short-circuits when the account already merged and not a re-upload pass (AC6)', async () => {
    const deps = makeDeps({ hasMerged: vi.fn(async () => true) })
    expect(await runMerge(deps)).toEqual({ status: 'already-merged' })
    expect(deps.bulkUploadCards).not.toHaveBeenCalled()
    expect(deps.markMerged).not.toHaveBeenCalled()
  })

  it('re-upload pass (sign-in): re-uploads cards even when already merged, but skips settings + mark', async () => {
    // The data-loss fix: on an actual sign-in the cards are re-uploaded so signed-out /
    // bulk-imported cards reach the cloud before hydrate — but the one-shot settings
    // merge and the merged mark are NOT touched (would clobber newer cloud settings).
    const deps = makeDeps({ hasMerged: vi.fn(async () => true) })
    const result = await runMerge(deps, { reuploadIfMerged: true })
    expect(result).toEqual({ status: 'merged' })
    expect(deps.bulkUploadCards).toHaveBeenCalledWith('access-tok', [makeCard(1), makeCard(2)])
    expect(deps.mergeProfileSettings).not.toHaveBeenCalled()
    expect(deps.markMerged).not.toHaveBeenCalled()
  })

  it('re-upload pass on a NOT-yet-merged account still does the full first merge', async () => {
    const deps = makeDeps() // hasMerged: false
    const result = await runMerge(deps, { reuploadIfMerged: true })
    expect(result).toEqual({ status: 'merged' })
    expect(deps.bulkUploadCards).toHaveBeenCalledWith('access-tok', [makeCard(1), makeCard(2)])
    expect(deps.mergeProfileSettings).toHaveBeenCalledWith('access-tok', SETTINGS)
    expect(deps.markMerged).toHaveBeenCalledWith('user-123')
  })

  it('re-upload pass: a bulk failure on an already-merged account → failed, mark untouched', async () => {
    const deps = makeDeps({
      hasMerged: vi.fn(async () => true),
      bulkUploadCards: vi.fn(async () => ({ ok: false, code: 'service_unavailable' }) as const),
    })
    expect(await runMerge(deps, { reuploadIfMerged: true })).toEqual({ status: 'failed' })
    expect(deps.mergeProfileSettings).not.toHaveBeenCalled()
    expect(deps.markMerged).not.toHaveBeenCalled()
  })

  it('happy path: bulk-uploads, merges settings, then marks merged (AC1/AC5/AC6)', async () => {
    const deps = makeDeps()
    const result = await runMerge(deps)
    expect(result).toEqual({ status: 'merged' })
    // Order: bulk first, then settings merge, then mark.
    expect(deps.bulkUploadCards).toHaveBeenCalledWith('access-tok', [makeCard(1), makeCard(2)])
    expect(deps.mergeProfileSettings).toHaveBeenCalledWith('access-tok', SETTINGS)
    expect(deps.markMerged).toHaveBeenCalledWith('user-123')
  })

  it('forwards local settings verbatim to the merge (AC5)', async () => {
    const settings: Settings = { hover_to_pause: false, native_language: null }
    const deps = makeDeps({ getLocalSettings: vi.fn(async () => settings) })
    await runMerge(deps)
    expect(deps.mergeProfileSettings).toHaveBeenCalledWith('access-tok', settings)
  })

  it('caps the payload at 100 cards — never sends an over-cap set (AC1)', async () => {
    const many = Array.from({ length: 150 }, (_, i) => makeCard(i))
    const deps = makeDeps({ getLocalCards: vi.fn(async () => many) })
    await runMerge(deps)
    const sent = (deps.bulkUploadCards as ReturnType<typeof vi.fn>).mock.calls[0][1] as Card[]
    expect(sent).toHaveLength(100)
  })

  it('over the cap: sends the NEWEST 100 by created_at (matches the server keep-newest policy)', async () => {
    // 120 local cards with strictly-increasing created_at (higher i = newer).
    const many = Array.from({ length: 120 }, (_, i) => ({
      ...makeCard(i),
      created_at: `2026-01-01T00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z`,
    }))
    const deps = makeDeps({ getLocalCards: vi.fn(async () => many) })
    await runMerge(deps)
    const sent = (deps.bulkUploadCards as ReturnType<typeof vi.fn>).mock.calls[0][1] as Card[]
    expect(sent).toHaveLength(100)
    const sentIds = new Set(sent.map((c) => c.id))
    expect(sentIds.has(makeCard(119).id)).toBe(true) // newest kept
    expect(sentIds.has(makeCard(20).id)).toBe(true) // boundary kept (top 100 = i=20..119)
    expect(sentIds.has(makeCard(19).id)).toBe(false) // just past the cap, dropped
    expect(sentIds.has(makeCard(0).id)).toBe(false) // oldest dropped
  })

  it('bulk failure → failed WITHOUT marking merged (AC12)', async () => {
    const deps = makeDeps({
      bulkUploadCards: vi.fn(async () => ({ ok: false, code: 'service_unavailable' }) as const),
    })
    expect(await runMerge(deps)).toEqual({ status: 'failed' })
    expect(deps.mergeProfileSettings).not.toHaveBeenCalled()
    expect(deps.markMerged).not.toHaveBeenCalled()
  })

  it('settings-merge failure → failed WITHOUT marking merged (AC12)', async () => {
    const deps = makeDeps({
      mergeProfileSettings: vi.fn(async () => ({ ok: false, code: 'network_error' }) as const),
    })
    expect(await runMerge(deps)).toEqual({ status: 'failed' })
    expect(deps.markMerged).not.toHaveBeenCalled()
  })
})
