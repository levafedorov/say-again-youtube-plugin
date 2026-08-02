import { describe, it, expect, vi } from 'vitest'
import { createAnalyticsService } from './analytics-service.js'
import type { ForwardedEvent, PostHogProvider } from '../providers/posthog-provider.js'

const INSTALL_ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'
const AT = '2026-08-02T10:00:00.000Z'

const silentLogger = { error: () => {} }

function fakeProvider() {
  const sent: ForwardedEvent[][] = []
  const provider: PostHogProvider = {
    async send(events) {
      sent.push(events)
    },
  }
  return { provider, sent, get last() { return sent.at(-1) ?? [] } }
}

function build(overrides: Partial<Parameters<typeof createAnalyticsService>[0]> = {}) {
  const fake = fakeProvider()
  const service = createAnalyticsService({
    provider: fake.provider,
    environment: 'prod',
    logger: silentLogger,
    ...overrides,
  })
  return { service, fake }
}

describe('analytics service — the SECOND enforcement of the allowlist', () => {
  it('AC A1.2: drops a property no allowlist names, even though the event is known', async () => {
    const { service, fake } = build()
    await service.ingest(INSTALL_ID, [
      { name: 'phrase_saved', props: { word_count: 3, phrase_text: 'guten Tag' }, at: AT },
    ])

    expect(fake.last).toHaveLength(1)
    expect(fake.last[0]!.properties).toMatchObject({ word_count: 3 })
    expect(fake.last[0]!.properties).not.toHaveProperty('phrase_text')
  })

  it('AC A1.2: a phrase pasted into an allowlisted ENUM field does not survive', async () => {
    const { service, fake } = build()
    await service.ingest(INSTALL_ID, [
      { name: 'subtitles_unavailable', props: { reason: 'the video was Ein schöner Tag' }, at: AT },
    ])

    expect(fake.last[0]!.properties).not.toHaveProperty('reason')
  })

  it('AC A1.2: `error_occurred` accepts only a member of the closed code list', async () => {
    const { service, fake } = build()
    await service.ingest(INSTALL_ID, [
      { name: 'error_occurred', props: { code: 'TypeError: cannot read x of undefined' }, at: AT },
      { name: 'error_occurred', props: { code: 'sync_pass_failed' }, at: AT },
    ])

    expect(fake.last[0]!.properties).not.toHaveProperty('code')
    expect(fake.last[1]!.properties).toMatchObject({ code: 'sync_pass_failed' })
  })

  it('fails CLOSED: an event with no row in the table yields no properties at all', async () => {
    const { service, fake } = build()
    // `review_session_abandoned` allows exactly `cards_rated` — everything else, even a
    // property that IS allowed on a sibling event, is dropped.
    await service.ingest(INSTALL_ID, [
      { name: 'review_session_abandoned', props: { cards_rated: 2, rating: 'easy' }, at: AT },
    ])

    expect(Object.keys(fake.last[0]!.properties).sort()).toEqual(['cards_rated', 'environment'])
  })

  it('drops an unknown event name silently — never an error the client could see', async () => {
    const { service, fake } = build()
    await service.ingest(INSTALL_ID, [
      { name: 'a_name_from_a_newer_client', props: { x: 1 }, at: AT },
      { name: 'session_started', props: { surface: 'watch', days_since_install: 4 }, at: AT },
    ])

    expect(fake.last).toHaveLength(1)
    expect(fake.last[0]!.event).toBe('session_started')
  })
})

describe('analytics service — the environment stamp (AC A1.10)', () => {
  it('stamps every event from OUR configuration', async () => {
    const { service, fake } = build({ environment: 'prod' })
    await service.ingest(INSTALL_ID, [{ name: 'session_started', props: {}, at: AT }])

    expect(fake.last[0]!.properties.environment).toBe('prod')
  })

  it('a client that SENDS `environment` cannot override it', async () => {
    const { service, fake } = build({ environment: 'dev' })
    await service.ingest(INSTALL_ID, [
      { name: 'session_started', props: { environment: 'prod', surface: 'watch' }, at: AT },
    ])

    expect(fake.last[0]!.properties.environment).toBe('dev')
  })

  it('carries the install id as the distinct id and the client clock as the timestamp', async () => {
    const { service, fake } = build()
    await service.ingest(INSTALL_ID, [{ name: 'session_started', props: {}, at: AT }])

    expect(fake.last[0]!.distinctId).toBe(INSTALL_ID)
    expect(fake.last[0]!.timestamp).toBe(AT)
  })
})

describe('analytics service — unconfigured and failing (AC A1.5, AC A1.7)', () => {
  it('with no provider it forwards nothing and does not throw', async () => {
    const service = createAnalyticsService({ provider: null, environment: 'dev', logger: silentLogger })

    await expect(
      service.ingest(INSTALL_ID, [{ name: 'session_started', props: {}, at: AT }]),
    ).resolves.toBeUndefined()
    await expect(service.recordUninstall(INSTALL_ID, 'other')).resolves.toBeUndefined()
  })

  it('a provider that throws is swallowed — the route still answers 204', async () => {
    const error = vi.fn()
    const service = createAnalyticsService({
      provider: {
        async send() {
          throw new Error('PostHog rejected the batch (HTTP 401)')
        },
      },
      environment: 'prod',
      logger: { error },
    })

    await expect(
      service.ingest(INSTALL_ID, [{ name: 'session_started', props: {}, at: AT }]),
    ).resolves.toBeUndefined()
    expect(error).toHaveBeenCalledTimes(1)
  })

  it('sends no request at all when every event in the batch was dropped', async () => {
    const send = vi.fn(async () => {})
    const service = createAnalyticsService({
      provider: { send },
      environment: 'prod',
      logger: silentLogger,
    })

    await service.ingest(INSTALL_ID, [{ name: 'nope', props: {}, at: AT }])

    expect(send).not.toHaveBeenCalled()
  })
})

describe('analytics service — the de-duplication uuid', () => {
  it("forwards the client's uuid verbatim — that pass-through IS the de-duplication", async () => {
    const { service, fake } = build()
    const uuid = '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d'
    await service.ingest(INSTALL_ID, [{ name: 'session_started', props: {}, at: AT, uuid }])

    expect(fake.last[0]!.uuid).toBe(uuid)
  })

  it('the same stored event ingested twice carries the same uuid both times', async () => {
    // The case it exists for: a 204 lost on the way back leaves the batch on disk and the
    // client sends it again. It is the same record, so it carries the same value, so the
    // vendor drops the second copy. Delivery is at-least-once; this is what makes that safe.
    const { service, fake } = build()
    const event = {
      name: 'phrase_saved',
      props: { word_count: 3 },
      at: AT,
      uuid: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
    }

    await service.ingest(INSTALL_ID, [event])
    const first = fake.last[0]!.uuid
    await service.ingest(INSTALL_ID, [event])
    const second = fake.last[0]!.uuid

    expect(first).toBe(second)
  })

  it('mints a replacement when a public caller sends junk, rather than rejecting the batch', async () => {
    const { service, fake } = build()
    await service.ingest(INSTALL_ID, [
      { name: 'session_started', props: {}, at: AT, uuid: 'not-a-uuid' },
      { name: 'phrase_saved', props: { word_count: 1 }, at: AT },
    ])

    expect(fake.last).toHaveLength(2)
    for (const forwarded of fake.last) {
      expect(forwarded.uuid).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
      )
    }
    // Two absent-or-junk uuids must not collapse into each other either.
    expect(fake.last[0]!.uuid).not.toBe(fake.last[1]!.uuid)
  })

  it('a replacement costs only that sender its own de-duplication', async () => {
    const { service, fake } = build()
    const junk = { name: 'session_started', props: {}, at: AT, uuid: '../../etc/passwd' }

    await service.ingest(INSTALL_ID, [junk])
    const first = fake.last[0]!.uuid
    await service.ingest(INSTALL_ID, [junk])
    const second = fake.last[0]!.uuid

    expect(first).not.toBe(second)
  })
})

describe('analytics service — the uninstall answer', () => {
  it('becomes a PostHog event against that install id, with the stamped environment', async () => {
    const { service, fake } = build({ environment: 'prod' })
    await service.recordUninstall(INSTALL_ID, 'found_better')

    expect(fake.last).toHaveLength(1)
    expect(fake.last[0]!.event).toBe('extension_uninstalled')
    expect(fake.last[0]!.distinctId).toBe(INSTALL_ID)
    expect(fake.last[0]!.properties).toMatchObject({ reason: 'found_better', environment: 'prod' })
  })
})
