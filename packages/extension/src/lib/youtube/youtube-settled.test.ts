import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  createSettleGate,
  whenYouTubeSettled,
  resetSettleLatchForTests,
} from './youtube-settled'
import { SETTLE_TIMEOUT_MS } from '../tuning'
import type { YouTubePlayerAdapter } from '../adapters/youtube-player-adapter'

// The gate is pure timing over injectable probes, so the suite runs under the
// package's `environment: 'node'` with fake timers — no DOM. For whenYouTubeSettled
// (which reads document.readyState) we stub a minimal global `document`.

describe('createSettleGate', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('resolves synchronously as "signal" when the signal is already true — no timer scheduled', async () => {
    const gate = createSettleGate({ signal: () => true, isComplete: () => false })
    await expect(gate).resolves.toBe('signal')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('resolves synchronously as "page-complete" when only readyState is complete', async () => {
    const gate = createSettleGate({ signal: () => false, isComplete: () => true })
    await expect(gate).resolves.toBe('page-complete')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('resolves on a later poll tick when the signal flips true after mount', async () => {
    let ready = false
    const gate = createSettleGate({ signal: () => ready, isComplete: () => false, pollMs: 100 })
    // Not resolved before the signal appears.
    ready = true
    await vi.advanceTimersByTimeAsync(100)
    await expect(gate).resolves.toBe('signal')
  })

  it('falls back to "timeout" when neither signal nor page-complete ever happens', async () => {
    const gate = createSettleGate({ signal: () => false, isComplete: () => false })
    await vi.advanceTimersByTimeAsync(SETTLE_TIMEOUT_MS)
    await expect(gate).resolves.toBe('timeout')
    // Both the poll and the timeout are cleared on resolve.
    expect(vi.getTimerCount()).toBe(0)
  })

  it('prefers signal over page-complete when both become true on the same tick', async () => {
    const gate = createSettleGate({ signal: () => true, isComplete: () => true, pollMs: 100 })
    await expect(gate).resolves.toBe('signal')
  })
})

function makeAdapter(opts: { player?: boolean; masthead?: boolean } = {}) {
  return {
    getPlayerRoot: () => (opts.player ? ({} as Element) : null),
    isMastheadRendered: () => opts.masthead ?? false,
  } as Pick<YouTubePlayerAdapter, 'getPlayerRoot' | 'isMastheadRendered'>
}

function setReadyState(state: DocumentReadyState) {
  ;(globalThis as { document?: unknown }).document = { readyState: state }
}

describe('whenYouTubeSettled (per-surface latch)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    resetSettleLatchForTests()
    setReadyState('interactive') // page still loading, so only the signal can settle
  })
  afterEach(() => {
    vi.useRealTimers()
    delete (globalThis as { document?: unknown }).document
  })

  it('watch settles on the player root; a second call for watch resolves instantly (latched)', async () => {
    await expect(whenYouTubeSettled('watch', makeAdapter({ player: true }))).resolves.toBe('signal')
    // Now latched: even an adapter with NO player resolves immediately.
    const gate = whenYouTubeSettled('watch', makeAdapter({ player: false }))
    await expect(gate).resolves.toBe('signal')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does NOT share the latch across surfaces — a settled dashboard still makes watch wait for the player', async () => {
    await expect(whenYouTubeSettled('dashboard', makeAdapter({ masthead: true }))).resolves.toBe(
      'signal',
    )
    // watch has never settled → with no player yet, it must not resolve from the dashboard latch.
    let resolved = false
    void whenYouTubeSettled('watch', makeAdapter({ player: false })).then(() => {
      resolved = true
    })
    await vi.advanceTimersByTimeAsync(1000)
    expect(resolved).toBe(false)
  })

  it('dashboard settles on the rendered masthead', async () => {
    await expect(whenYouTubeSettled('dashboard', makeAdapter({ masthead: true }))).resolves.toBe(
      'signal',
    )
  })
})
