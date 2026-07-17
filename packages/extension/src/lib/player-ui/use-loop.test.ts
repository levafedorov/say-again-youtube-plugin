import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { effectScope } from 'vue'
import { useLoop } from './use-loop'

// A controllable rAF: each requestAnimationFrame stores its callback; runFrame() runs
// the latest so we can step the loop deterministically without a real clock.
let rafCb: FrameRequestCallback | null = null
let rafId = 0
beforeEach(() => {
  rafId = 0
  rafCb = null
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    rafCb = cb
    return ++rafId
  })
  vi.stubGlobal('cancelAnimationFrame', () => {
    rafCb = null
  })
})
afterEach(() => vi.unstubAllGlobals())
function runFrame() {
  rafCb?.(0)
}

function fakeAdapter() {
  let t = 0
  return {
    getCurrentTime: () => t,
    seekTo: vi.fn((s: number): boolean => {
      t = s
      return true
    }),
    setTime: (s: number) => {
      t = s
    },
  }
}

describe('useLoop', () => {
  it('start() seeks to the loop start, marks looping, and re-seeks when the clock passes the end', () => {
    const adapter = fakeAdapter()
    const scope = effectScope()
    const loop = scope.run(() => useLoop(adapter))!

    loop.start(2, 5)
    expect(loop.looping.value).toBe(true)
    expect(adapter.seekTo).toHaveBeenLastCalledWith(2) // seekTo(start) also plays

    // Clock inside the window → no re-seek.
    adapter.setTime(4)
    runFrame()
    expect(adapter.seekTo).toHaveBeenCalledTimes(1)

    // Clock reaches the end → re-seek to the start.
    adapter.setTime(5)
    runFrame()
    expect(adapter.seekTo).toHaveBeenCalledTimes(2)
    expect(adapter.seekTo).toHaveBeenLastCalledWith(2)

    scope.stop()
  })

  it('stop() clears looping and the rAF stops re-seeking', () => {
    const adapter = fakeAdapter()
    const scope = effectScope()
    const loop = scope.run(() => useLoop(adapter))!

    loop.start(0, 3)
    loop.stop()
    expect(loop.looping.value).toBe(false)

    const before = adapter.seekTo.mock.calls.length
    adapter.setTime(10)
    runFrame() // the tick returns early once looping is false
    expect(adapter.seekTo.mock.calls.length).toBe(before)

    scope.stop()
  })

  it('toggle() starts when idle and stops when looping', () => {
    const adapter = fakeAdapter()
    const scope = effectScope()
    const loop = scope.run(() => useLoop(adapter))!

    loop.toggle(1, 4)
    expect(loop.looping.value).toBe(true)
    loop.toggle(1, 4)
    expect(loop.looping.value).toBe(false)

    scope.stop()
  })

  it('auto-stops on scope dispose (no leaked rAF re-seek)', () => {
    const adapter = fakeAdapter()
    const scope = effectScope()
    const loop = scope.run(() => useLoop(adapter))!

    loop.start(0, 2)
    scope.stop() // onScopeDispose → stop()
    expect(loop.looping.value).toBe(false)

    const before = adapter.seekTo.mock.calls.length
    adapter.setTime(9)
    runFrame()
    expect(adapter.seekTo.mock.calls.length).toBe(before)
  })
})
