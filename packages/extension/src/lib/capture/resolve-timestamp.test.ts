import { describe, it, expect } from 'vitest'
import { resolveTimestamp, CAPTION_HEAD_START_SEC } from './resolve-timestamp'

const mockEl = {} as Element

describe('resolveTimestamp', () => {
  it('uses recorded segment time minus head-start when segment time is known', () => {
    const getSegmentTime = (_: Element) => 10.0
    const result = resolveTimestamp({
      segment: mockEl,
      getSegmentTime,
      currentTime: 20.0,
    })
    expect(result).toBeCloseTo(10.0 - CAPTION_HEAD_START_SEC)
  })

  it('falls back to currentTime minus head-start when segment has no recorded time', () => {
    const getSegmentTime = (_: Element) => undefined
    const result = resolveTimestamp({
      segment: mockEl,
      getSegmentTime,
      currentTime: 5.0,
    })
    expect(result).toBeCloseTo(5.0 - CAPTION_HEAD_START_SEC)
  })

  it('falls back to currentTime minus head-start when segment is null', () => {
    const getSegmentTime = (_: Element) => undefined
    const result = resolveTimestamp({
      segment: null,
      getSegmentTime,
      currentTime: 3.0,
    })
    expect(result).toBeCloseTo(3.0 - CAPTION_HEAD_START_SEC)
  })

  it('floors the result at 0 (never returns negative)', () => {
    const getSegmentTime = (_: Element) => 0.2
    const result = resolveTimestamp({
      segment: mockEl,
      getSegmentTime,
      currentTime: 0.0,
      headStartSec: 1.0,
    })
    expect(result).toBe(0)
  })

  it('respects a custom headStartSec override', () => {
    const getSegmentTime = (_: Element) => 8.0
    const result = resolveTimestamp({
      segment: mockEl,
      getSegmentTime,
      currentTime: 0.0,
      headStartSec: 0.5,
    })
    expect(result).toBeCloseTo(7.5)
  })
})
