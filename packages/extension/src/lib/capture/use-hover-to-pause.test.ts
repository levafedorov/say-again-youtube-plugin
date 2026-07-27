import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { ref, nextTick } from 'vue'
import type { VideoPlayerAdapter } from '../adapters/video-player-adapter'
import { useHoverToPause } from './use-hover-to-pause'
import { mountComposable } from '../../test-utils/mount-composable'

// useHoverToPause wires document-level mouseover/mouseout listeners in onMounted
// and drives the player only through the adapter. The suite runs under
// `environment: 'node'` (no DOM, matching the rest of the package), so instead of
// a real document + dispatched MouseEvents we:
//   (a) stub `document` to CAPTURE the handlers the composable registers, then
//       invoke them directly with plain fake events, and
//   (b) mount the composable through mountComposable (a no-op Vue renderer) so
//       onMounted/onUnmounted actually fire — no DOM, no extra test dependency.

type Handler = (e: { target?: unknown; relatedTarget?: unknown }) => void

let listeners: Record<string, Handler>
let removed: string[]

beforeEach(() => {
  listeners = {}
  removed = []
  ;(globalThis as { document?: unknown }).document = {
    addEventListener: (type: string, fn: Handler) => {
      listeners[type] = fn
    },
    removeEventListener: (type: string, fn: Handler) => {
      if (listeners[type] === fn) {
        delete listeners[type]
        removed.push(type)
      }
    },
  }
})

afterEach(() => {
  delete (globalThis as { document?: unknown }).document
})

// Opaque node stand-ins; the fake adapter decides which one counts as "within the
// subtitle area" by identity, so the test never needs real DOM nodes.
const inside = { id: 'inside' }
const outside = { id: 'outside' }

function makeAdapter(opts: { paused?: boolean; ad?: boolean } = {}) {
  const adapter = {
    isWithinSubtitle: (node: unknown) => node === inside,
    isPaused: () => opts.paused ?? false,
    isAdPlaying: () => opts.ad ?? false,
    pause: vi.fn(() => true),
    play: vi.fn(() => true),
    // Unused by the composable, present only to satisfy the interface.
    getCurrentTime: () => 0,
    seekTo: () => true,
    getCurrentVideoInfo: () => ({ platform: 'youtube', videoId: '', videoTitle: '', videoUrl: '' }),
    navigateTo: () => {},
    getPlayerRoot: () => null,
    getSubtitleSelectableCss: () => '',
  }
  return adapter as typeof adapter & VideoPlayerAdapter
}

const over = (target: unknown) => ({ target })
const out = (target: unknown, relatedTarget: unknown) => ({ target, relatedTarget })

describe('useHoverToPause', () => {
  it('pauses a playing video on hover-in and resumes on hover-out', () => {
    const adapter = makeAdapter()
    const unmount = mountComposable(() => useHoverToPause(adapter, () => true))

    listeners.mouseover(over(inside))
    expect(adapter.pause).toHaveBeenCalledOnce()

    listeners.mouseout(out(inside, outside))
    expect(adapter.play).toHaveBeenCalledOnce()

    unmount()
  })

  it('does not pause when hover-to-pause is disabled (AC 5)', () => {
    const adapter = makeAdapter()
    const unmount = mountComposable(() => useHoverToPause(adapter, () => false))

    listeners.mouseover(over(inside))
    expect(adapter.pause).not.toHaveBeenCalled()

    unmount()
  })

  it('does not hold the ad paused when hovering during an ad (Story 10.2, DD-21)', () => {
    const adapter = makeAdapter({ ad: true })
    const unmount = mountComposable(() => useHoverToPause(adapter, () => true))

    // Hover-to-pause is ON and the cursor is in the subtitle area, but an ad is
    // playing → the ad must not be paused.
    listeners.mouseover(over(inside))
    expect(adapter.pause).not.toHaveBeenCalled()

    unmount()
  })

  it('never resumes a video the user paused themselves (AC 4)', () => {
    const adapter = makeAdapter({ paused: true })
    const unmount = mountComposable(() => useHoverToPause(adapter, () => true))

    listeners.mouseover(over(inside))
    expect(adapter.pause).not.toHaveBeenCalled()

    // Hover-out must not resume: nothing was paused by hover.
    listeners.mouseout(out(inside, outside))
    expect(adapter.play).not.toHaveBeenCalled()

    unmount()
  })

  it('stays paused while the pointer moves between segments inside the area', () => {
    const adapter = makeAdapter()
    const unmount = mountComposable(() => useHoverToPause(adapter, () => true))

    listeners.mouseover(over(inside))
    expect(adapter.pause).toHaveBeenCalledOnce()

    // relatedTarget is still inside the subtitle subtree → not a real exit.
    listeners.mouseout(out(inside, inside))
    expect(adapter.play).not.toHaveBeenCalled()

    unmount()
  })

  it('resumes immediately when the setting is switched off mid-hover (AC 5)', async () => {
    const enabled = ref(true)
    const adapter = makeAdapter()
    const unmount = mountComposable(() => useHoverToPause(adapter, () => enabled.value))

    listeners.mouseover(over(inside))
    expect(adapter.pause).toHaveBeenCalledOnce()

    // No pointer event fires while the cursor is stationary, so the internal
    // watch(enabled) is what must resume the video here.
    enabled.value = false
    await nextTick()
    expect(adapter.play).toHaveBeenCalledOnce()

    unmount()
  })

  it('removes its document listeners on unmount', () => {
    const adapter = makeAdapter()
    const unmount = mountComposable(() => useHoverToPause(adapter, () => true))
    unmount()

    expect(removed).toContain('mouseover')
    expect(removed).toContain('mouseout')
    expect(listeners.mouseover).toBeUndefined()
    expect(listeners.mouseout).toBeUndefined()
  })

  // Story 2.6: interactionOpen as a second "keep paused" source.
  // Drive it via a ref so the watch fires after nextTick().

  it('stays paused on hover-out while an interaction overlay is open (AC 1)', async () => {
    const open = ref(false)
    const adapter = makeAdapter()
    const unmount = mountComposable(() => useHoverToPause(adapter, () => true, () => open.value))

    listeners.mouseover(over(inside))
    expect(adapter.pause).toHaveBeenCalledOnce()

    open.value = true
    await nextTick()

    listeners.mouseout(out(inside, outside))
    expect(adapter.play).not.toHaveBeenCalled()

    unmount()
  })

  it('pauses a playing video when interactionOpen becomes true with no prior hover', async () => {
    const open = ref(false)
    const adapter = makeAdapter()
    const unmount = mountComposable(() => useHoverToPause(adapter, () => true, () => open.value))

    open.value = true
    await nextTick()
    expect(adapter.pause).toHaveBeenCalledOnce()

    unmount()
  })

  it('resumes when overlay closes and cursor is off subtitle (AC 3)', async () => {
    const open = ref(false)
    const adapter = makeAdapter()
    const unmount = mountComposable(() => useHoverToPause(adapter, () => true, () => open.value))

    open.value = true
    await nextTick()
    expect(adapter.pause).toHaveBeenCalledOnce()

    open.value = false
    await nextTick()
    expect(adapter.play).toHaveBeenCalledOnce()

    unmount()
  })

  it('opening overlay has no effect when hover-to-pause is disabled (AC 4)', async () => {
    const open = ref(false)
    const adapter = makeAdapter()
    const unmount = mountComposable(() => useHoverToPause(adapter, () => false, () => open.value))

    open.value = true
    await nextTick()
    expect(adapter.pause).not.toHaveBeenCalled()

    unmount()
  })

  // Redesign #1: an active loop/replay OWNS playback — hovering the subs must not pause it.
  it('does not pause on hover while a loop/replay is active (playback has priority)', () => {
    const playbackActive = ref(true)
    const adapter = makeAdapter()
    const unmount = mountComposable(() =>
      useHoverToPause(adapter, () => true, () => false, () => false, () => false, () => playbackActive.value),
    )

    // Hovering the subtitle would normally pause — but the active loop/replay suppresses it.
    listeners.mouseover(over(inside))
    expect(adapter.pause).not.toHaveBeenCalled()

    unmount()
  })

  it('after a loop/replay takes over and leaves the video paused, cursor-leave does not resume it', async () => {
    const playbackActive = ref(false)
    let paused = false
    const adapter = Object.assign(makeAdapter(), {
      isPaused: () => paused,
      pause: vi.fn(() => {
        paused = true
        return true
      }),
      play: vi.fn(() => {
        paused = false
        return true
      }),
    })
    const unmount = mountComposable(() =>
      useHoverToPause(adapter, () => true, () => false, () => false, () => false, () => playbackActive.value),
    )

    // Hover pauses the playing video.
    listeners.mouseover(over(inside))
    expect(adapter.pause).toHaveBeenCalledOnce()
    expect(paused).toBe(true)

    // A replay takes over (playback owns the player), then finishes — leaving the video
    // paused at the segment end (its own pause).
    playbackActive.value = true
    await nextTick()
    playbackActive.value = false
    await nextTick()

    // Cursor leaves the subtitle. The replay's "stays paused" must stand — no hover resume
    // (previously a short replay left a stale pausedByHover that resumed here).
    listeners.mouseout(out(inside, outside))
    expect(adapter.play).not.toHaveBeenCalled()
    expect(paused).toBe(true)

    unmount()
  })

  it('an active loop/replay overrides even a forced pause source (capture surface)', () => {
    const playbackActive = ref(true)
    const adapter = makeAdapter()
    const unmount = mountComposable(() =>
      // forcePause() is true (a capture card is open) but a loop/replay is running…
      useHoverToPause(adapter, () => true, () => false, () => false, () => true, () => playbackActive.value),
    )
    // …so nothing is held — the loop/replay drives the player.
    listeners.mouseover(over(inside))
    expect(adapter.pause).not.toHaveBeenCalled()

    unmount()
  })

  it('never calls play on a user-paused video across overlay open/close (AC 6)', async () => {
    const open = ref(false)
    const adapter = makeAdapter({ paused: true })
    const unmount = mountComposable(() => useHoverToPause(adapter, () => true, () => open.value))

    open.value = true
    await nextTick()
    expect(adapter.pause).not.toHaveBeenCalled()

    open.value = false
    await nextTick()
    expect(adapter.play).not.toHaveBeenCalled()

    unmount()
  })
})
