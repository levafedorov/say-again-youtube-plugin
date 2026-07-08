import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mountComposable } from '../../test-utils/mount-composable'
import { useForegroundRefresh } from './use-foreground-refresh'

// Capture the handlers the composable registers on document/window so the test can
// invoke them directly (node env, no real DOM — same approach as the capture tests).
type Handler = (e?: unknown) => void

function stubEnv(visibilityState: 'visible' | 'hidden' = 'visible') {
  const docHandlers: Record<string, Handler> = {}
  const winHandlers: Record<string, Handler> = {}
  const state = { visibilityState }

  vi.stubGlobal('document', {
    addEventListener: (type: string, h: Handler) => { docHandlers[type] = h },
    removeEventListener: (type: string) => { delete docHandlers[type] },
    get visibilityState() { return state.visibilityState },
  })
  vi.stubGlobal('window', {
    addEventListener: (type: string, h: Handler) => { winHandlers[type] = h },
    removeEventListener: (type: string) => { delete winHandlers[type] },
  })

  return { docHandlers, winHandlers, state }
}

describe('useForegroundRefresh', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('fires onForeground when the tab becomes visible (visibilitychange)', () => {
    const env = stubEnv('visible')
    const onForeground = vi.fn()
    mountComposable(() => useForegroundRefresh(onForeground))

    env.docHandlers['visibilitychange']?.()
    expect(onForeground).toHaveBeenCalledTimes(1)
  })

  it('does NOT fire when the tab goes hidden', () => {
    const env = stubEnv('hidden')
    const onForeground = vi.fn()
    mountComposable(() => useForegroundRefresh(onForeground))

    env.docHandlers['visibilitychange']?.()
    expect(onForeground).not.toHaveBeenCalled()
  })

  it('fires on window focus (covers two side-by-side windows)', () => {
    const env = stubEnv('visible')
    const onForeground = vi.fn()
    mountComposable(() => useForegroundRefresh(onForeground))

    env.winHandlers['focus']?.()
    expect(onForeground).toHaveBeenCalledTimes(1)
  })

  it('coalesces a visibilitychange + focus burst into a single call', () => {
    const env = stubEnv('visible')
    const onForeground = vi.fn()
    mountComposable(() => useForegroundRefresh(onForeground))

    // Both events fire when returning to the tab — should collapse to one pull.
    env.docHandlers['visibilitychange']?.()
    env.winHandlers['focus']?.()
    expect(onForeground).toHaveBeenCalledTimes(1)

    // After the coalesce window, a later return fires again.
    vi.advanceTimersByTime(1000)
    env.winHandlers['focus']?.()
    expect(onForeground).toHaveBeenCalledTimes(2)
  })

  it('removes its listeners on unmount', () => {
    const env = stubEnv('visible')
    const onForeground = vi.fn()
    const unmount = mountComposable(() => useForegroundRefresh(onForeground))

    unmount()
    expect(env.docHandlers['visibilitychange']).toBeUndefined()
    expect(env.winHandlers['focus']).toBeUndefined()
  })
})
