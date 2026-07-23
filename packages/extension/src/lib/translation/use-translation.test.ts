import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { TranslateMessageResponse } from '../messaging/translate-message'

const mockSendMessage = vi.fn<() => Promise<TranslateMessageResponse>>()

// Stub `browser` global (unavailable in the node test environment)
beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('browser', { runtime: { sendMessage: mockSendMessage } })
})

import { useTranslation } from './use-translation'

describe('useTranslation', () => {
  it('translate() sets loading while in flight then done on success', async () => {
    mockSendMessage.mockResolvedValue({ ok: true, translation: 'привет' })
    const { translationState, translate } = useTranslation()

    const p = translate('hello', 'ru')
    expect(translationState.value.status).toBe('loading')
    await p
    expect(translationState.value).toEqual({ status: 'done', text: 'привет' })
  })

  it('translate() sets error on ok:false response', async () => {
    mockSendMessage.mockResolvedValue({ ok: false, code: 'translation_unavailable' })
    const { translationState, translate } = useTranslation()

    await translate('hello', 'ru')
    // The failure code is carried through so callers can tell a content failure from a
    // connectivity failure (the anonymous offline hint keys off network/503).
    expect(translationState.value).toEqual({ status: 'error', code: 'translation_unavailable' })
  })

  it('translate() sets error when sendMessage throws', async () => {
    mockSendMessage.mockRejectedValue(new Error('bg unavailable'))
    const { translationState, translate } = useTranslation()

    await translate('hello', 'ru')
    // A thrown sendMessage (worker unreachable) is a connectivity failure → network_error.
    expect(translationState.value).toEqual({ status: 'error', code: 'network_error' })
  })

  it('undefined response (background never responded) → error, not a throw', async () => {
    mockSendMessage.mockResolvedValue(undefined as unknown as TranslateMessageResponse)
    const { translationState, translate } = useTranslation()

    await expect(translate('hello', 'ru')).resolves.toBeUndefined()
    expect(translationState.value).toEqual({ status: 'error' })
  })

  it('resetTranslation() sets state back to idle', async () => {
    mockSendMessage.mockResolvedValue({ ok: true, translation: 'hi' })
    const { translationState, translate, resetTranslation } = useTranslation()

    await translate('hello', 'ru')
    expect(translationState.value.status).toBe('done')

    resetTranslation()
    expect(translationState.value).toEqual({ status: 'idle' })
  })

  it('stale-response guard: reset before response arrives → response is discarded', async () => {
    let resolveMsg!: (r: TranslateMessageResponse) => void
    mockSendMessage.mockReturnValue(new Promise((r) => { resolveMsg = r }))

    const { translationState, translate, resetTranslation } = useTranslation()
    const p = translate('hello', 'ru')

    // Dismiss / new selection before response arrives
    resetTranslation()
    expect(translationState.value.status).toBe('idle')

    resolveMsg({ ok: true, translation: 'привет' })
    await p

    // Stale response must be discarded; state stays idle
    expect(translationState.value).toEqual({ status: 'idle' })
  })

  it('stale-response guard: second translate overtakes first → first response discarded', async () => {
    let resolveFirst!: (r: TranslateMessageResponse) => void
    mockSendMessage
      .mockReturnValueOnce(new Promise((r) => { resolveFirst = r }))
      .mockResolvedValueOnce({ ok: true, translation: 'second result' })

    const { translationState, translate } = useTranslation()
    const p1 = translate('hello', 'ru')
    const p2 = translate('world', 'ru')

    await p2
    expect(translationState.value).toEqual({ status: 'done', text: 'second result' })

    resolveFirst({ ok: true, translation: 'first result' })
    await p1

    // First (stale) response must still be discarded
    expect(translationState.value).toEqual({ status: 'done', text: 'second result' })
  })

  it('presetTranslation shows a stored translation immediately, with no request (8.2, FR29)', () => {
    const { translationState, presetTranslation } = useTranslation()
    presetTranslation('привет')
    expect(translationState.value).toEqual({ status: 'done', text: 'привет' })
    expect(mockSendMessage).not.toHaveBeenCalled()
  })

  it('presetTranslation discards a late in-flight translate response (stale guard)', async () => {
    let resolveMsg!: (r: TranslateMessageResponse) => void
    mockSendMessage.mockReturnValue(new Promise((r) => { resolveMsg = r }))

    const { translationState, translate, presetTranslation } = useTranslation()
    const p = translate('hello', 'ru')
    presetTranslation('stored')
    resolveMsg({ ok: true, translation: 'late live result' })
    await p

    // The preset must win; the late response is stale and discarded.
    expect(translationState.value).toEqual({ status: 'done', text: 'stored' })
  })
})
