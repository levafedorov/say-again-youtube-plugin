// The two "not again" clauses of SRS §4.19's `phrase_saved` row, at the seams that own them.
//
// `phrase_saved` fires once per card that reaches storage — "not again when the card
// later syncs to the cloud, and not once per card during the bulk upload at first
// sign-in". The store's own suite can only show that the paths which LAND cards locally
// are silent. It cannot show anything about the two cloud paths, because neither of them
// goes through the store at all: the first sign-in's upload is `runMerge` in the worker,
// and the later delivery is `runSyncPass`. Both are pure, dependency-injected functions,
// so both can simply be run and asked.
//
// These two tests look thin and are not. A person signing in with ninety saved cards is
// the single largest burst of card writes the product ever performs, and the sync pass is
// the one that repeats forever afterwards. If either ever learned to raise the event —
// which is one careless import away, since both live beside the code that does — the
// number the whole batch exists to produce would stop meaning "somebody saved a phrase"
// and start meaning "somebody owned some phrases". Nothing else in the suite would notice.
//
// Written from the acceptance criteria and the published seam only.
import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { AuthSession, Card } from '@say-again/shared'
import type { Settings } from '../storage/settings'
import type { OutboxOp } from '../storage/outbox-repository'

// The analytics seam (DD-32). Mocked here for the assertion rather than for module
// loading: these two modules are being asked whether they raise anything at all.
vi.mock('../analytics/track', () => ({ track: vi.fn(), trackError: vi.fn() }))

import { track, trackError } from '../analytics/track'
import { runMerge, type MergeDeps } from './merge-service'
import { runSyncPass, type SyncPassDeps } from './sync-engine'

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

const NINETY = Array.from({ length: 90 }, (_, i) => makeCard(i))

function mergeDeps(overrides: Partial<MergeDeps> = {}): MergeDeps {
  return {
    getSession: vi.fn(async () => SESSION),
    hasMerged: vi.fn(async () => false),
    markMerged: vi.fn(async () => {}),
    getLocalCards: vi.fn(async () => NINETY),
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

function syncDeps(overrides: Partial<SyncPassDeps> = {}): SyncPassDeps {
  return {
    getSession: vi.fn(async () => SESSION),
    getOutbox: vi.fn(async () => []),
    dequeueOp: vi.fn(async () => {}),
    postCard: vi.fn(async () => ({ ok: true as const })),
    deleteCard: vi.fn(async () => ({ ok: true as const })),
    postReview: vi.fn(async () => ({ ok: true as const })),
    listCards: vi.fn(async () => ({ ok: true as const, cards: [makeCard(1)] })),
    applyHydration: vi.fn(async () => {}),
    getSignOutEpoch: vi.fn(() => 0),
    // DD-41: no bulk upload outstanding unless a test says otherwise.
    isUploadPending: vi.fn(async () => false),
    ...overrides,
  }
}

function analyticsCalls(): unknown[] {
  return [...vi.mocked(track).mock.calls, ...vi.mocked(trackError).mock.calls]
}

describe('the first sign-in uploads a deck and counts no saves (SRS §4.19, `phrase_saved`)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('ninety cards going up to the cloud at once raise nothing', async () => {
    const deps = mergeDeps()
    expect(await runMerge(deps)).toEqual({ status: 'merged' })
    expect(deps.bulkUploadCards).toHaveBeenCalledWith('access-tok', NINETY)

    // The upload really happened, and it counted nothing. One sign-in must not look like
    // a person saving ninety phrases in a second.
    expect(analyticsCalls()).toEqual([])
  })

  it('the sign-in re-upload pass counts nothing either', async () => {
    // The same cards go up a second time on a later sign-in (the data-loss fix). Counting
    // there would make signing in on a second machine look like saving the deck again.
    const deps = mergeDeps({ hasMerged: vi.fn(async () => true) })
    expect(await runMerge(deps, { reuploadIfMerged: true })).toEqual({ status: 'merged' })
    expect(deps.bulkUploadCards).toHaveBeenCalled()

    expect(analyticsCalls()).toEqual([])
  })
})

describe('a card reaching the cloud later is not a second save (SRS §4.19, `phrase_saved`)', () => {
  beforeEach(() => vi.clearAllMocks())

  it('delivering a queued card to the cloud raises nothing', async () => {
    const createOp: OutboxOp = { kind: 'create', card: makeCard(1) }
    const deps = syncDeps({ getOutbox: vi.fn(async () => [createOp]) })
    await runSyncPass(deps)
    expect(deps.postCard).toHaveBeenCalled()

    // The save was counted when the card reached local storage. This is the same card
    // arriving somewhere else, and it must not be counted a second time — otherwise every
    // online save counts twice and every offline one counts once.
    expect(analyticsCalls()).toEqual([])
  })

  it('pulling the cloud deck down raises nothing', async () => {
    const deps = syncDeps({
      listCards: vi.fn(async () => ({ ok: true as const, cards: NINETY })),
    })
    await runSyncPass(deps)
    expect(deps.applyHydration).toHaveBeenCalled()

    expect(analyticsCalls()).toEqual([])
  })
})
