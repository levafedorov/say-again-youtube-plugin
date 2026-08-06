import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import type { VideoPlayerAdapter } from '../adapters/video-player-adapter'
import type { CaptionTimingSource } from './timing-source'
import { useSubtitleCapture } from './use-subtitle-capture'
import { mountComposable } from '../../test-utils/mount-composable'

// Same harness rationale as use-hover-to-pause.test.ts: the composable wires its
// listeners in onMounted and reaches the page only through the adapter, `window`,
// and `window.getSelection()`. Under `environment: 'node'` we stub `window`/
// `document` to capture the registered handlers and invoke them with fake events +
// a fake Selection, with the adapter and timing source mocked — so the pure
// capture logic (in-subtitle gate, timing-vs-fallback, selection reset) is covered
// without a real DOM.

type Handler = (e: Event) => void

let winListeners: Record<string, Handler>
let docListeners: Record<string, Handler>
let removed: string[]
let selection: Selection | null

// Opaque node stand-ins; the fake adapter decides which counts as "within the
// subtitle area" by identity, so the test never needs real DOM nodes.
const inside = { id: 'inside' } as unknown as Node
const outside = { id: 'outside' } as unknown as Node

beforeEach(() => {
  winListeners = {}
  docListeners = {}
  removed = []
  selection = null
  ;(globalThis as { window?: unknown }).window = {
    addEventListener: (type: string, fn: Handler) => {
      winListeners[type] = fn
    },
    removeEventListener: (type: string, fn: Handler) => {
      if (winListeners[type] === fn) {
        delete winListeners[type]
        removed.push(`window:${type}`)
      }
    },
    getSelection: () => selection,
  }
  ;(globalThis as { document?: unknown }).document = {
    // `contains` is what the selection seam (lib/platform/shadow-selection.ts, DD-33)
    // asks the root, to verify that the selection it is about to hand back really lives
    // in this document rather than in some other tree. The native-caption path passes
    // the document as its root, so the stub has to be able to answer — and it answers
    // yes, because in this file "which subtree" is the ADAPTER's question, decided by
    // node identity in `makeAdapter`; the seam's document-level check is a strictly
    // wider one that a real page passes for any real caption selection.
    contains: () => true,
    addEventListener: (type: string, fn: Handler) => {
      docListeners[type] = fn
    },
    removeEventListener: (type: string, fn: Handler) => {
      if (docListeners[type] === fn) {
        delete docListeners[type]
        removed.push(`document:${type}`)
      }
    },
  }
})

afterEach(() => {
  delete (globalThis as { window?: unknown }).window
  delete (globalThis as { document?: unknown }).document
})

function makeAdapter(opts: { ad?: boolean } = {}) {
  const adapter = {
    isWithinSubtitle: (node: unknown) => node === inside,
    getCurrentTime: vi.fn(() => 10),
    isAdPlaying: () => opts.ad ?? false,
    // Unused by this composable, present only to satisfy the interface.
    seekTo: () => true,
    pause: () => true,
    play: () => true,
    isPaused: () => false,
    getCurrentVideoInfo: () => ({ platform: 'youtube', videoId: '', videoTitle: '', videoUrl: '' }),
    navigateTo: () => {},
    getPlayerRoot: () => null,
    getSubtitleSelectableCss: () => '',
  }
  return adapter as typeof adapter & VideoPlayerAdapter
}

function makeTiming(time: number | undefined) {
  return {
    getTimeForSelection: vi.fn(() => time),
    disconnect: vi.fn(),
  } satisfies CaptionTimingSource
}

// A fake Selection whose single range reports a known rect and resolves
// inside/outside the subtitle subtree (the adapter decides by identity).
function setSelection(opts: { text: string; collapsed?: boolean; within?: boolean }) {
  const range = {
    commonAncestorContainer: opts.within === false ? outside : inside,
    getBoundingClientRect: () => ({ left: 100, width: 40, top: 200 }),
    // No text-node start/end containers → expandRangeToWords is a no-op here; the
    // capture reads the phrase from range.toString() (the whole-word expansion itself
    // is covered by expand-selection.test with a real DOM).
    toString: () => opts.text,
  } as unknown as Range
  selection = {
    isCollapsed: opts.collapsed ?? false,
    toString: () => opts.text,
    getRangeAt: () => range,
    removeAllRanges: vi.fn(),
  } as unknown as Selection
  return selection
}

const mouseup = {} as Event

describe('useSubtitleCapture', () => {
  it('captures an in-subtitle selection and uses the timing-source timestamp', () => {
    const adapter = makeAdapter()
    let api!: ReturnType<typeof useSubtitleCapture>
    const unmount = mountComposable(() => {
      api = useSubtitleCapture(adapter, makeTiming(7))
    })

    setSelection({ text: '  hello  ' })
    docListeners.mouseup(mouseup)

    // text trimmed; x = left + width/2 = 120; y = top = 200; timestamp from timing.
    expect(api.selectedPhrase.value).toEqual({ text: 'hello', timestamp: 7, x: 120, y: 200 })

    unmount()
  })

  it('falls back to currentTime minus head-start when timing returns undefined', () => {
    const adapter = makeAdapter()
    let api!: ReturnType<typeof useSubtitleCapture>
    const unmount = mountComposable(() => {
      api = useSubtitleCapture(adapter, makeTiming(undefined))
    })

    setSelection({ text: 'hi' })
    docListeners.mouseup(mouseup)

    // 10 (currentTime) − 0.75 (FALLBACK_HEAD_START_SEC).
    expect(api.selectedPhrase.value?.timestamp).toBeCloseTo(9.25)

    unmount()
  })

  it('ignores a collapsed selection', () => {
    const adapter = makeAdapter()
    let api!: ReturnType<typeof useSubtitleCapture>
    const unmount = mountComposable(() => {
      api = useSubtitleCapture(adapter, makeTiming(7))
    })

    setSelection({ text: 'hello', collapsed: true })
    docListeners.mouseup(mouseup)

    expect(api.selectedPhrase.value).toBeNull()

    unmount()
  })

  it('ignores a whitespace-only selection', () => {
    const adapter = makeAdapter()
    let api!: ReturnType<typeof useSubtitleCapture>
    const unmount = mountComposable(() => {
      api = useSubtitleCapture(adapter, makeTiming(7))
    })

    setSelection({ text: '   ' })
    docListeners.mouseup(mouseup)

    expect(api.selectedPhrase.value).toBeNull()

    unmount()
  })

  it('ignores a selection outside the subtitle area', () => {
    const adapter = makeAdapter()
    let api!: ReturnType<typeof useSubtitleCapture>
    const unmount = mountComposable(() => {
      api = useSubtitleCapture(adapter, makeTiming(7))
    })

    setSelection({ text: 'hello', within: false })
    docListeners.mouseup(mouseup)

    expect(api.selectedPhrase.value).toBeNull()

    unmount()
  })

  it('ignores an in-subtitle selection while an ad is playing (Story 10.2, DD-21)', () => {
    const adapter = makeAdapter({ ad: true })
    let api!: ReturnType<typeof useSubtitleCapture>
    const unmount = mountComposable(() => {
      api = useSubtitleCapture(adapter, makeTiming(7))
    })

    // A perfectly valid in-subtitle selection — but an ad is showing, so no phrase.
    setSelection({ text: 'buy now' })
    docListeners.mouseup(mouseup)

    expect(api.selectedPhrase.value).toBeNull()

    unmount()
  })

  it('clearSelection resets the phrase and clears the native selection', () => {
    const adapter = makeAdapter()
    let api!: ReturnType<typeof useSubtitleCapture>
    const unmount = mountComposable(() => {
      api = useSubtitleCapture(adapter, makeTiming(5))
    })

    const sel = setSelection({ text: 'hello' })
    docListeners.mouseup(mouseup)
    expect(api.selectedPhrase.value).not.toBeNull()

    api.clearSelection()
    expect(api.selectedPhrase.value).toBeNull()
    expect(sel.removeAllRanges).toHaveBeenCalled()

    unmount()
  })

  it('blocks mousemove propagation only during an in-subtitle drag', () => {
    const adapter = makeAdapter()
    const unmount = mountComposable(() => useSubtitleCapture(adapter, makeTiming(0)))

    // No prior in-subtitle mousedown → propagation is left alone.
    const before = vi.fn()
    winListeners.mousemove({ buttons: 1, stopPropagation: before } as unknown as Event)
    expect(before).not.toHaveBeenCalled()

    // After pressing inside the subtitle, a left-button drag is stopped so the
    // selection isn't hijacked by YouTube's own handlers.
    winListeners.mousedown({ target: inside } as unknown as Event)
    const during = vi.fn()
    winListeners.mousemove({ buttons: 1, stopPropagation: during } as unknown as Event)
    expect(during).toHaveBeenCalledOnce()

    unmount()
  })

  it('prevents dragstart inside the subtitle area but not outside it', () => {
    const adapter = makeAdapter()
    const unmount = mountComposable(() => useSubtitleCapture(adapter, makeTiming(0)))

    const insidePrevent = vi.fn()
    winListeners.dragstart({ target: inside, preventDefault: insidePrevent } as unknown as Event)
    expect(insidePrevent).toHaveBeenCalledOnce()

    const outsidePrevent = vi.fn()
    winListeners.dragstart({ target: outside, preventDefault: outsidePrevent } as unknown as Event)
    expect(outsidePrevent).not.toHaveBeenCalled()

    unmount()
  })

  it('removes its window and document listeners on unmount', () => {
    const unmount = mountComposable(() => useSubtitleCapture(makeAdapter(), makeTiming(0)))
    unmount()

    expect(removed).toEqual(
      expect.arrayContaining([
        'window:mousedown',
        'window:mouseup',
        'window:mousemove',
        'window:dragstart',
        'document:mouseup',
      ]),
    )
  })
})
