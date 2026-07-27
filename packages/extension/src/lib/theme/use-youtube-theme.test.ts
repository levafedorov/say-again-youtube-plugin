import { describe, it, expect, vi, afterEach } from 'vitest'
import type { Ref, ComputedRef } from 'vue'
import { mountComposable } from '../../test-utils/mount-composable'
import { useYouTubeTheme } from './use-youtube-theme'

// Node test env (DD-11): stub document.documentElement + MutationObserver and
// drive the attribute changes by hand — the composable's whole DOM surface is
// hasAttribute + one attribute observer.
type MutationCallback = () => void

function stubEnv(darkAttr: boolean) {
  const state = { dark: darkAttr }
  const observers: {
    callback: MutationCallback
    target: unknown
    options: unknown
    disconnected: boolean
  }[] = []

  vi.stubGlobal('document', {
    documentElement: {
      hasAttribute: (name: string) => name === 'dark' && state.dark,
    },
  })
  vi.stubGlobal(
    'MutationObserver',
    class {
      callback: MutationCallback
      entry: (typeof observers)[number]
      constructor(cb: MutationCallback) {
        this.callback = cb
        this.entry = { callback: cb, target: null, options: null, disconnected: false }
        observers.push(this.entry)
      }
      observe(target: unknown, options: unknown) {
        this.entry.target = target
        this.entry.options = options
      }
      disconnect() {
        this.entry.disconnected = true
      }
    },
  )

  return { state, observers }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('useYouTubeTheme', () => {
  it('reads the dark attribute synchronously at setup (dark)', () => {
    stubEnv(true)
    let result!: { isDark: Ref<boolean>; theme: ComputedRef<'dark' | 'light'> }
    mountComposable(() => {
      result = useYouTubeTheme()
    })
    expect(result.isDark.value).toBe(true)
    expect(result.theme.value).toBe('dark')
  })

  it('reads the dark attribute synchronously at setup (light)', () => {
    stubEnv(false)
    let result!: { isDark: Ref<boolean>; theme: ComputedRef<'dark' | 'light'> }
    mountComposable(() => {
      result = useYouTubeTheme()
    })
    expect(result.isDark.value).toBe(false)
    expect(result.theme.value).toBe('light')
  })

  it('observes documentElement attribute changes filtered to `dark`', () => {
    const env = stubEnv(false)
    mountComposable(() => useYouTubeTheme())
    expect(env.observers).toHaveLength(1)
    expect(env.observers[0].options).toEqual({ attributes: true, attributeFilter: ['dark'] })
  })

  it('flips the ref live when the attribute appears / disappears', () => {
    const env = stubEnv(false)
    let result!: { isDark: Ref<boolean>; theme: ComputedRef<'dark' | 'light'> }
    mountComposable(() => {
      result = useYouTubeTheme()
    })

    env.state.dark = true
    env.observers[0].callback()
    expect(result.theme.value).toBe('dark')

    env.state.dark = false
    env.observers[0].callback()
    expect(result.theme.value).toBe('light')
  })

  it('disconnects the observer when the owning scope is disposed', () => {
    const env = stubEnv(true)
    const unmount = mountComposable(() => useYouTubeTheme())
    expect(env.observers[0].disconnected).toBe(false)
    unmount()
    expect(env.observers[0].disconnected).toBe(true)
  })
})
