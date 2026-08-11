import { describe, it, expect, beforeEach } from 'vitest'
import {
  getReplayLatch,
  setReplayLatch,
  clearReplayLatch,
} from './pending-card-replay-latch'
import { REPLAY_LATCH_TTL_MS } from '../tuning'

beforeEach(() => {
  clearReplayLatch()
})

describe('pending-card-replay-latch (8.2 remount resilience)', () => {
  it('starts empty', () => {
    expect(getReplayLatch()).toBeNull()
  })

  it('round-trips a latch (module state survives across reads — the whole point vs storage)', () => {
    const latch = { cardId: 'c1', videoId: 'VID', expiresAt: 1_000 }
    setReplayLatch(latch)
    expect(getReplayLatch()).toEqual(latch)
    // A second read returns the same latch — a remount re-reading it re-opens the card.
    expect(getReplayLatch()).toEqual(latch)
  })

  it('clears', () => {
    setReplayLatch({ cardId: 'c1', videoId: 'VID', expiresAt: 1_000 })
    clearReplayLatch()
    expect(getReplayLatch()).toBeNull()
  })

  it('exposes a positive TTL bound', () => {
    expect(REPLAY_LATCH_TTL_MS).toBeGreaterThan(0)
  })
})
