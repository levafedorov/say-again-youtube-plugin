import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { effectScope } from 'vue'
import { useLoop } from './use-loop'

// A controllable rAF: each requestAnimationFrame stores its callback; runFrame() runs
// the latest so we can step the loop deterministically. Fake timers drive the silent
// gap between repetitions.
let rafCb: FrameRequestCallback | null = null
let rafId = 0
beforeEach(() => {
  rafId = 0
  rafCb = null
  vi.useFakeTimers()
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    rafCb = cb
    return ++rafId
  })
  vi.stubGlobal('cancelAnimationFrame', () => {
    rafCb = null
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
function runFrame() {
  rafCb?.(0)
}

function fakeAdapter() {
  let t = 0
  let rate = 1
  return {
    getCurrentTime: () => t,
    getPlaybackRate: () => rate,
    seekTo: vi.fn((s: number): boolean => {
      t = s
      return true
    }),
    pause: vi.fn((): boolean => true),
    play: vi.fn((): boolean => true),
    setTime: (s: number) => {
      t = s
    },
    setRate: (r: number) => {
      rate = r
    },
  }
}

describe('useLoop', () => {
  describe('loop()', () => {
    it('at the segment end it pauses for the segment length, then replays from the start', () => {
      const adapter = fakeAdapter()
      const scope = effectScope()
      const loop = scope.run(() => useLoop(adapter))!

      loop.loop(2, 5) // a 3-second segment
      expect(loop.looping.value).toBe(true)
      expect(loop.active.value).toBe(true)
      expect(adapter.seekTo).toHaveBeenLastCalledWith(2) // seekTo(start) also plays

      // Clock inside the window → no pause, no re-seek.
      adapter.setTime(4)
      runFrame()
      expect(adapter.pause).not.toHaveBeenCalled()
      expect(adapter.seekTo).toHaveBeenCalledTimes(1)

      // Clock reaches the end → PAUSE, and NOT yet re-seek (we're in the silent gap).
      adapter.setTime(5)
      runFrame()
      expect(adapter.pause).toHaveBeenCalledTimes(1)
      expect(adapter.seekTo).toHaveBeenCalledTimes(1)

      // The rAF keeps running during the gap but doesn't re-pause.
      runFrame()
      expect(adapter.pause).toHaveBeenCalledTimes(1)

      // Before the full gap (3s = 3000ms) elapses → still no replay.
      vi.advanceTimersByTime(2999)
      expect(adapter.seekTo).toHaveBeenCalledTimes(1)
      // Gap elapsed → replay from the start; still looping.
      vi.advanceTimersByTime(1)
      expect(adapter.seekTo).toHaveBeenCalledTimes(2)
      expect(adapter.seekTo).toHaveBeenLastCalledWith(2)
      expect(loop.looping.value).toBe(true)

      scope.stop()
    })
  })

  describe('replay()', () => {
    it('plays once then pauses just before the end and STOPS — no gap, no repeat', () => {
      const adapter = fakeAdapter()
      const scope = effectScope()
      const loop = scope.run(() => useLoop(adapter))!

      loop.replay(2, 5) // play [2, 5) once
      expect(loop.active.value).toBe(true)
      expect(loop.looping.value).toBe(false) // a replay is not a loop
      expect(adapter.seekTo).toHaveBeenLastCalledWith(2)

      // Still short of the guarded end (5 - 0.06 = 4.94) → keep playing.
      adapter.setTime(4.9)
      runFrame()
      expect(adapter.pause).not.toHaveBeenCalled()

      // Reaches the guarded end → PAUSE once, mark inactive, and stop stepping.
      adapter.setTime(4.95)
      runFrame()
      expect(adapter.pause).toHaveBeenCalledTimes(1)
      expect(loop.active.value).toBe(false)

      // No gap timer, no re-seek — it does not repeat.
      const seeks = adapter.seekTo.mock.calls.length
      vi.advanceTimersByTime(10_000)
      adapter.setTime(10)
      runFrame()
      expect(adapter.seekTo.mock.calls.length).toBe(seeks)
      expect(adapter.pause).toHaveBeenCalledTimes(1)

      scope.stop()
    })
  })

  describe('safety net', () => {
    it('releases active if the clock never reaches the end (video ended / user paused)', () => {
      const adapter = fakeAdapter()
      const scope = effectScope()
      const loop = scope.run(() => useLoop(adapter))!

      loop.replay(2, 5)
      expect(loop.active.value).toBe(true)

      // Clock stalls below the pause point (4.94) — the video ended or the user paused it.
      adapter.setTime(3)
      runFrame()
      expect(loop.active.value).toBe(true) // still waiting, no premature stop

      // After the safety window ((5-2)*1000 + 1500 slack) ownership is released, so it can't
      // strand `active` (and the hover-to-pause suppression) true forever.
      vi.advanceTimersByTime(3000 + 1500)
      expect(loop.active.value).toBe(false)

      scope.stop()
    })

    it('scales the safety window by the playback rate (slow speed does not trip it mid-segment)', () => {
      const adapter = fakeAdapter()
      adapter.setRate(0.5) // half speed → a 3s segment takes 6s of real time
      const scope = effectScope()
      const loop = scope.run(() => useLoop(adapter))!

      loop.replay(2, 5)
      adapter.setTime(3)
      runFrame()

      // At the rate-1 window (4500ms) it must NOT have stopped yet — the segment is only
      // half-played in real time.
      vi.advanceTimersByTime(4500)
      expect(loop.active.value).toBe(true)

      // Past the real window ((5-2)*1000 / 0.5 + 1500 = 7500ms) it releases.
      vi.advanceTimersByTime(7500 - 4500 + 1)
      expect(loop.active.value).toBe(false)

      scope.stop()
    })
  })

  describe('short segment', () => {
    it('a segment shorter than the end-guard still plays at least REPLAY_MIN_PLAY_SEC (no frame-1 pause)', () => {
      const adapter = fakeAdapter()
      const scope = effectScope()
      const loop = scope.run(() => useLoop(adapter))!

      loop.replay(1.0, 1.045) // 45 ms segment — shorter than the end guard (60 ms)
      adapter.setTime(1.0)
      runFrame()
      expect(adapter.pause).not.toHaveBeenCalled() // pause point floored to 1.0 + 0.15

      adapter.setTime(1.15)
      runFrame()
      expect(adapter.pause).toHaveBeenCalledTimes(1)

      scope.stop()
    })
  })

  describe('stop()', () => {
    it('clears looping/active, the rAF, and any pending gap; does NOT resume by default', () => {
      const adapter = fakeAdapter()
      const scope = effectScope()
      const loop = scope.run(() => useLoop(adapter))!

      loop.loop(0, 3)
      adapter.setTime(3)
      runFrame() // enters the gap (pause scheduled)
      loop.stop()
      expect(loop.looping.value).toBe(false)
      expect(loop.active.value).toBe(false)
      expect(adapter.play).not.toHaveBeenCalled() // no resume unless asked

      const before = adapter.seekTo.mock.calls.length
      vi.advanceTimersByTime(10_000) // the gap timer was cleared → no replay
      adapter.setTime(10)
      runFrame()
      expect(adapter.seekTo.mock.calls.length).toBe(before)

      scope.stop()
    })

    it('stop({ resume: true }) resumes playback (turning a loop off continues the video)', () => {
      const adapter = fakeAdapter()
      const scope = effectScope()
      const loop = scope.run(() => useLoop(adapter))!

      loop.loop(0, 3)
      adapter.setTime(3)
      runFrame() // paused in the gap
      loop.stop({ resume: true })
      expect(adapter.play).toHaveBeenCalledTimes(1)

      scope.stop()
    })
  })

  describe('toggleLoop()', () => {
    it('starts a loop when idle and stops+resumes when looping', () => {
      const adapter = fakeAdapter()
      const scope = effectScope()
      const loop = scope.run(() => useLoop(adapter))!

      loop.toggleLoop(1, 4)
      expect(loop.looping.value).toBe(true)
      loop.toggleLoop(1, 4)
      expect(loop.looping.value).toBe(false)
      expect(adapter.play).toHaveBeenCalledTimes(1) // toggling off resumes

      scope.stop()
    })
  })

  it('auto-stops on scope dispose (no leaked rAF / gap replay)', () => {
    const adapter = fakeAdapter()
    const scope = effectScope()
    const loop = scope.run(() => useLoop(adapter))!

    loop.loop(0, 2)
    adapter.setTime(2)
    runFrame() // enters the gap
    scope.stop() // onScopeDispose → stop() clears the gap timer
    expect(loop.looping.value).toBe(false)

    const before = adapter.seekTo.mock.calls.length
    vi.advanceTimersByTime(10_000)
    adapter.setTime(9)
    runFrame()
    expect(adapter.seekTo.mock.calls.length).toBe(before)
  })
})
