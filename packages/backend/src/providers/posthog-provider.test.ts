import { describe, it, expect, vi } from 'vitest'
import { createPostHogProvider, PostHogForwardError, type ForwardedEvent } from './posthog-provider.js'

const EVENT_UUID = '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d'

const EVENT: ForwardedEvent = {
  event: 'session_started',
  distinctId: '3f2504e0-4f89-41d3-9a0c-0305e82c3301',
  properties: { surface: 'watch', days_since_install: 4, environment: 'prod' },
  timestamp: '2026-08-02T10:00:00.000Z',
  uuid: EVENT_UUID,
}

function okFetch() {
  return vi.fn(async (_url: string, _init?: RequestInit) => new Response(null, { status: 200 }))
}

function bodyOf(fetchMock: ReturnType<typeof okFetch>): Record<string, unknown> {
  const init = fetchMock.mock.calls[0]![1]!
  return JSON.parse(init.body as string) as Record<string, unknown>
}

describe('PostHog provider', () => {
  it('posts ONE request to {host}/batch/ carrying the key and the whole batch', async () => {
    const fetchMock = okFetch()
    const provider = createPostHogProvider({
      apiKey: 'phc_test',
      host: 'https://eu.i.posthog.com',
      fetch: fetchMock as unknown as typeof globalThis.fetch,
    })

    await provider.send([EVENT, { ...EVENT, event: 'phrase_saved' }])

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]![0]).toBe('https://eu.i.posthog.com/batch/')
    const body = bodyOf(fetchMock)
    expect(body.api_key).toBe('phc_test')
    expect(body.batch).toHaveLength(2)
    expect(typeof body.sent_at).toBe('string')
  })

  it('tolerates a trailing slash on the configured host', async () => {
    const fetchMock = okFetch()
    const provider = createPostHogProvider({
      apiKey: 'phc_test',
      host: 'https://eu.i.posthog.com/',
      fetch: fetchMock as unknown as typeof globalThis.fetch,
    })

    await provider.send([EVENT])

    expect(fetchMock.mock.calls[0]![0]).toBe('https://eu.i.posthog.com/batch/')
  })

  it('sets $process_person_profile:false on every event, so no person profiles accumulate', async () => {
    const fetchMock = okFetch()
    const provider = createPostHogProvider({
      apiKey: 'phc_test',
      host: 'https://eu.i.posthog.com',
      fetch: fetchMock as unknown as typeof globalThis.fetch,
    })

    await provider.send([EVENT, { ...EVENT, event: 'phrase_saved' }])

    const batch = bodyOf(fetchMock).batch as Array<{ properties: Record<string, unknown> }>
    for (const item of batch) expect(item.properties.$process_person_profile).toBe(false)
  })

  it('sets $geoip_disable:true — the only IP PostHog can see is our own server\'s', async () => {
    // Review finding, 2026-08-02. Every event is posted by the backend, so PostHog would
    // resolve the location of a Google data centre and stamp it on all of them. A
    // country chart reading 100% of one wrong place is worse than no country chart, and
    // `posthog-node` disables this by default for the same reason — a default we do not
    // inherit, because DD-32 deliberately posts the raw batch instead of using the SDK.
    const fetchMock = okFetch()
    const provider = createPostHogProvider({
      apiKey: 'phc_test',
      host: 'https://eu.i.posthog.com',
      fetch: fetchMock as unknown as typeof globalThis.fetch,
    })

    await provider.send([EVENT, { ...EVENT, event: 'phrase_saved' }])

    const batch = bodyOf(fetchMock).batch as Array<{ properties: Record<string, unknown> }>
    for (const item of batch) expect(item.properties.$geoip_disable).toBe(true)
  })

  it('maps our fields onto PostHog\'s: distinct_id, timestamp, and the event\'s own uuid', async () => {
    const fetchMock = okFetch()
    const provider = createPostHogProvider({
      apiKey: 'phc_test',
      host: 'https://eu.i.posthog.com',
      fetch: fetchMock as unknown as typeof globalThis.fetch,
    })

    await provider.send([EVENT])

    const batch = bodyOf(fetchMock).batch as Array<Record<string, unknown>>
    expect(batch[0]!.event).toBe('session_started')
    expect(batch[0]!.distinct_id).toBe(EVENT.distinctId)
    expect(batch[0]!.timestamp).toBe(EVENT.timestamp)
    expect(batch[0]!.uuid).toBe(EVENT_UUID)
  })

  it('forwards the SAME uuid when the same event is sent twice — this is the de-duplication', async () => {
    // The case it exists for: a 204 lost on the way back, or a browser killed between the
    // 204 and the client's own dropSent. The batch is still on disk, so it goes again —
    // and because the uuid was minted once and stored on the record, PostHog sees the same
    // value and drops the second. Minting one here instead would give the duplicate a
    // fresh identity and de-duplicate nothing.
    const fetchMock = okFetch()
    const provider = createPostHogProvider({
      apiKey: 'phc_test',
      host: 'https://eu.i.posthog.com',
      fetch: fetchMock as unknown as typeof globalThis.fetch,
    })

    await provider.send([EVENT])
    await provider.send([EVENT])

    const uuids = fetchMock.mock.calls.map((call) => {
      const parsed = JSON.parse((call[1]!.body as string)) as { batch: Array<{ uuid: string }> }
      return parsed.batch[0]!.uuid
    })
    expect(uuids[0]).toBe(EVENT_UUID)
    expect(uuids[1]).toBe(EVENT_UUID)
  })

  it('sends nothing at all for an empty batch', async () => {
    const fetchMock = okFetch()
    const provider = createPostHogProvider({
      apiKey: 'phc_test',
      host: 'https://eu.i.posthog.com',
      fetch: fetchMock as unknown as typeof globalThis.fetch,
    })

    await provider.send([])

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('throws a status-only error when PostHog rejects — never the payload', async () => {
    const fetchMock = vi.fn(
      async (_url: string, _init?: RequestInit) => new Response('{"error":"bad key"}', { status: 401 }),
    )
    const provider = createPostHogProvider({
      apiKey: 'phc_wrong',
      host: 'https://eu.i.posthog.com',
      fetch: fetchMock as unknown as typeof globalThis.fetch,
    })

    await expect(provider.send([EVENT])).rejects.toBeInstanceOf(PostHogForwardError)
    await expect(provider.send([EVENT])).rejects.toMatchObject({ status: 401 })
  })
})
