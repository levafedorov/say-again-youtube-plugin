import { describe, it, expect, beforeEach, vi } from 'vitest'
import type { PendingCardReplay } from './pending-card-replay-repository'

// Stateful in-memory mock of wxt/storage (same defineItem pattern as the other repos).
let store: PendingCardReplay | null = null
vi.mock('wxt/storage', () => ({
  storage: {
    defineItem: () => ({
      getValue: vi.fn(async () => store),
      setValue: vi.fn(async (v: PendingCardReplay | null) => {
        store = v
      }),
    }),
  },
}))

import {
  consumePendingCardReplay,
  setPendingCardReplay,
} from './pending-card-replay-repository'
import { PENDING_CARD_REPLAY_TTL_MS } from '../tuning'

const REC: PendingCardReplay = { cardId: 'card-1', videoId: 'VID', setAt: 1_000 }

beforeEach(() => {
  store = null
})

describe('pending-card-replay-repository — one-shot consume (DD-17)', () => {
  it('returns the record when the videoId matches and it is fresh, and clears it', async () => {
    await setPendingCardReplay(REC)
    const rec = await consumePendingCardReplay('VID', 2_000)
    expect(rec).toEqual(REC)
    expect(store).toBeNull()
  })

  it('is one-shot: a second consume returns null', async () => {
    await setPendingCardReplay(REC)
    await consumePendingCardReplay('VID', 2_000)
    expect(await consumePendingCardReplay('VID', 2_000)).toBeNull()
  })

  it('drops (and still clears) a record for a different video — a plain visit never opens a card', async () => {
    await setPendingCardReplay(REC)
    expect(await consumePendingCardReplay('OTHER', 2_000)).toBeNull()
    expect(store).toBeNull()
  })

  it('drops (and still clears) a record older than the TTL', async () => {
    await setPendingCardReplay(REC)
    expect(await consumePendingCardReplay('VID', REC.setAt + PENDING_CARD_REPLAY_TTL_MS)).toBeNull()
    expect(store).toBeNull()
  })

  it('returns null with no record (plain reload)', async () => {
    expect(await consumePendingCardReplay('VID', 2_000)).toBeNull()
  })

  it('drops the record when the mounted page has no videoId', async () => {
    await setPendingCardReplay(REC)
    expect(await consumePendingCardReplay(null, 2_000)).toBeNull()
    expect(store).toBeNull()
  })
})
