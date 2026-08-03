import { describe, it, expect, vi } from 'vitest'
import { createAnalyticsRoute } from './analytics.js'
import { ANALYTICS_MAX_BATCH } from '@say-again/shared'
import type { AnalyticsService, IngestEvent } from '../../services/analytics-service.js'

const INSTALL_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'

function stubService() {
  const ingest = vi.fn<(installId: string, events: IngestEvent[]) => Promise<void>>(
    async () => {},
  )
  const recordUninstall = vi.fn(async () => {})
  const service: AnalyticsService = { ingest, recordUninstall }
  return { service, ingest, recordUninstall }
}

function post(route: ReturnType<typeof createAnalyticsRoute>, path: string, body: unknown) {
  return route.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

function event(name: string, props: Record<string, unknown> = {}): unknown {
  return { name, props, at: '2026-08-02T10:00:00.000Z' }
}

describe('POST /a/e', () => {
  it('AC-105: answers 204 on a valid batch and hands it to the service', async () => {
    const { service, ingest } = stubService()
    const res = await post(createAnalyticsRoute(service), '/e', {
      install_id: INSTALL_ID,
      events: [event('phrase_saved', { word_count: 3 })],
    })

    expect(res.status).toBe(204)
    expect(ingest).toHaveBeenCalledTimes(1)
    expect(ingest.mock.calls[0]![0]).toBe(INSTALL_ID)
    expect(ingest.mock.calls[0]![1]).toHaveLength(1)
  })

  it('AC-105, DD-32: answers 204 for an event name the server has never heard of — an older or newer client must never start erroring', async () => {
    const { service, ingest } = stubService()
    const res = await post(createAnalyticsRoute(service), '/e', {
      install_id: INSTALL_ID,
      events: [event('some_event_from_the_future', { anything: 1 })],
    })

    // The envelope is valid, so it reaches the service — which drops the unknown name.
    // What matters here is that the WIRE answer is not a 4xx.
    expect(res.status).toBe(204)
    expect(ingest).toHaveBeenCalledTimes(1)
  })

  it('answers 204 for a body that is not JSON at all, and forwards nothing', async () => {
    const { service, ingest } = stubService()
    const res = await post(createAnalyticsRoute(service), '/e', 'not json {{{')

    expect(res.status).toBe(204)
    expect(ingest).not.toHaveBeenCalled()
  })

  it('drops a batch whose install_id is not a v4 UUID, still with 204', async () => {
    const { service, ingest } = stubService()
    const res = await post(createAnalyticsRoute(service), '/e', {
      install_id: 'bob@example.com',
      events: [event('session_started')],
    })

    expect(res.status).toBe(204)
    expect(ingest).not.toHaveBeenCalled()
  })

  it('drops a batch longer than ANALYTICS_MAX_BATCH, still with 204', async () => {
    const { service, ingest } = stubService()
    const events = Array.from({ length: ANALYTICS_MAX_BATCH + 1 }, () => event('session_started'))
    const res = await post(createAnalyticsRoute(service), '/e', { install_id: INSTALL_ID, events })

    expect(res.status).toBe(204)
    expect(ingest).not.toHaveBeenCalled()
  })

  it('is unauthenticated by design — no token is asked for, so none can leak', async () => {
    const { service, ingest } = stubService()
    // No Authorization header anywhere. Requiring one would attach an identity to the
    // one thing built not to have one.
    const res = await post(createAnalyticsRoute(service), '/e', {
      install_id: INSTALL_ID,
      events: [event('session_started')],
    })

    expect(res.status).toBe(204)
    expect(ingest).toHaveBeenCalledTimes(1)
  })

  it('awaits the forward before answering — a Cloud Run response may end CPU', async () => {
    let resolved = false
    const service: AnalyticsService = {
      ingest: async () => {
        await new Promise((r) => setTimeout(r, 10))
        resolved = true
      },
      recordUninstall: async () => {},
    }
    const res = await post(createAnalyticsRoute(service), '/e', {
      install_id: INSTALL_ID,
      events: [event('session_started')],
    })

    expect(res.status).toBe(204)
    expect(resolved).toBe(true)
  })
})

describe('POST /a/uninstall', () => {
  it('records a reason from the closed enum', async () => {
    const { service, recordUninstall } = stubService()
    const res = await post(createAnalyticsRoute(service), '/uninstall', {
      install_id: INSTALL_ID,
      reason: 'too_expensive',
    })

    expect(res.status).toBe(204)
    expect(recordUninstall).toHaveBeenCalledWith(INSTALL_ID, 'too_expensive')
  })

  it('AC-102: refuses free text in `reason` — the route cannot receive prose', async () => {
    const { service, recordUninstall } = stubService()
    const res = await post(createAnalyticsRoute(service), '/uninstall', {
      install_id: INSTALL_ID,
      reason: 'the phrase I was trying to save was "guten Tag"',
    })

    expect(res.status).toBe(204)
    expect(recordUninstall).not.toHaveBeenCalled()
  })

  it('ignores any extra field somebody adds to the body', async () => {
    const { service, recordUninstall } = stubService()
    const res = await post(createAnalyticsRoute(service), '/uninstall', {
      install_id: INSTALL_ID,
      reason: 'other',
      email: 'someone@example.com',
      comment: 'a free-text comment nobody asked for',
    })

    expect(res.status).toBe(204)
    // Zod strips unknown keys, so only the two contract fields reach the service.
    expect(recordUninstall).toHaveBeenCalledWith(INSTALL_ID, 'other')
  })

  it('drops a malformed install_id, still with 204', async () => {
    const { service, recordUninstall } = stubService()
    const res = await post(createAnalyticsRoute(service), '/uninstall', {
      install_id: 'not-a-uuid',
      reason: 'other',
    })

    expect(res.status).toBe(204)
    expect(recordUninstall).not.toHaveBeenCalled()
  })
})
