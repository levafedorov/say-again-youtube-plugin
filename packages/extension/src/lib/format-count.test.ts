import { describe, it, expect } from 'vitest'
import { formatCountCompact } from './format-count'

// Boundary cases straight from the mockup's compact() rules (AC-82).
describe('formatCountCompact', () => {
  it('keeps exact numbers below 1000', () => {
    expect(formatCountCompact(0)).toBe('0')
    expect(formatCountCompact(1)).toBe('1')
    expect(formatCountCompact(999)).toBe('999')
  })

  it('formats 1000–9999 as one-decimal k with .0 dropped', () => {
    expect(formatCountCompact(1000)).toBe('1k')
    expect(formatCountCompact(1234)).toBe('1.2k')
    expect(formatCountCompact(1500)).toBe('1.5k')
    expect(formatCountCompact(9999)).toBe('10k') // toFixed(1) rounds 9.999 up to '10.0' → '10k'
  })

  it('formats 10000–999999 as rounded thousands', () => {
    expect(formatCountCompact(10_000)).toBe('10k')
    expect(formatCountCompact(15_400)).toBe('15k')
    expect(formatCountCompact(999_499)).toBe('999k')
  })

  it('formats a million and up as one-decimal m with .0 dropped', () => {
    expect(formatCountCompact(1_000_000)).toBe('1m')
    expect(formatCountCompact(1_200_000)).toBe('1.2m')
    expect(formatCountCompact(2_000_000)).toBe('2m')
  })
})
