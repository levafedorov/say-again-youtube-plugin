import { describe, it, expect } from 'vitest'
import type { Card } from '@say-again/shared'
import { mergeSrsState } from './hydration-merge'

const card = (id: string, over: Partial<Card> = {}): Card => ({
  id,
  platform: 'youtube',
  video_id: 'abc',
  video_title: 'A video',
  video_url: 'https://www.youtube.com/watch?v=abc',
  phrase_text: `phrase ${id}`,
  timestamp_seconds: 10,
  created_at: '2026-07-01T10:00:00.000Z',
  translation: null,
  translation_status: 'pending',
  translation_lang: null,
  srs_due_at: '2026-07-01T10:00:00.000Z',
  srs_interval_days: 0,
  srs_ease: 2.5,
  srs_reps: 0,
  srs_reviewed_at: null,
  ...over,
})

describe('mergeSrsState (DD-26, AC-94)', () => {
  it('keeps the local schedule when the local rating is newer', () => {
    const local = [card('a', { srs_reviewed_at: '2026-07-24T12:00:00.000Z', srs_interval_days: 4, srs_reps: 2 })]
    const cloud = [card('a', { srs_reviewed_at: '2026-07-20T12:00:00.000Z', srs_interval_days: 1, srs_reps: 1 })]
    const [merged] = mergeSrsState(local, cloud)
    expect(merged.srs_reviewed_at).toBe('2026-07-24T12:00:00.000Z')
    expect(merged.srs_interval_days).toBe(4)
    expect(merged.srs_reps).toBe(2)
  })

  it('takes the cloud schedule when the cloud rating is newer', () => {
    const local = [card('a', { srs_reviewed_at: '2026-07-20T12:00:00.000Z', srs_interval_days: 1 })]
    const cloud = [card('a', { srs_reviewed_at: '2026-07-24T12:00:00.000Z', srs_interval_days: 9 })]
    const [merged] = mergeSrsState(local, cloud)
    expect(merged.srs_interval_days).toBe(9)
  })

  it('lets a rated local card beat a never-rated cloud card', () => {
    const local = [card('a', { srs_reviewed_at: '2026-07-24T12:00:00.000Z', srs_interval_days: 4 })]
    const cloud = [card('a', { srs_reviewed_at: null, srs_interval_days: 0 })]
    expect(mergeSrsState(local, cloud)[0].srs_interval_days).toBe(4)
  })

  it('lets a never-rated local card lose to a rated cloud card', () => {
    const local = [card('a', { srs_reviewed_at: null, srs_interval_days: 0 })]
    const cloud = [card('a', { srs_reviewed_at: '2026-07-24T12:00:00.000Z', srs_interval_days: 4 })]
    expect(mergeSrsState(local, cloud)[0].srs_interval_days).toBe(4)
  })

  it('prefers the cloud when neither side has ever been rated', () => {
    const local = [card('a', { srs_due_at: '2026-01-01T00:00:00.000Z' })]
    const cloud = [card('a', { srs_due_at: '2026-09-09T00:00:00.000Z' })]
    expect(mergeSrsState(local, cloud)[0].srs_due_at).toBe('2026-09-09T00:00:00.000Z')
  })

  it('takes every non-SRS field from the cloud even when the local schedule wins', () => {
    const local = [card('a', { srs_reviewed_at: '2026-07-24T12:00:00.000Z', translation: null, translation_status: 'pending' })]
    const cloud = [card('a', { srs_reviewed_at: null, translation: 'el sonido', translation_status: 'done', translation_lang: 'es' })]
    const [merged] = mergeSrsState(local, cloud)
    expect(merged.translation).toBe('el sonido')
    expect(merged.translation_status).toBe('done')
    expect(merged.srs_reviewed_at).toBe('2026-07-24T12:00:00.000Z')
  })

  it('keeps cloud membership: a card missing from the cloud disappears locally', () => {
    // align-on-403 depends on this — the merge must not resurrect deleted cards.
    const merged = mergeSrsState([card('a'), card('gone')], [card('a')])
    expect(merged.map((c) => c.id)).toEqual(['a'])
  })

  it('adopts a card the cloud has and this device does not', () => {
    const merged = mergeSrsState([], [card('new')])
    expect(merged).toHaveLength(1)
    expect(merged[0].srs_due_at).toBeDefined()
  })

  it('fills defaults for a cloud card that predates the SRS columns', () => {
    const legacy = { ...card('a') } as Record<string, unknown>
    delete legacy.srs_due_at
    delete legacy.srs_reviewed_at
    delete legacy.srs_ease
    const [merged] = mergeSrsState([], [legacy as unknown as Card])
    expect(merged.srs_due_at).toBe('2026-07-01T10:00:00.000Z')
    expect(merged.srs_ease).toBe(2.5)
    expect(merged.srs_reviewed_at).toBeNull()
  })
})
