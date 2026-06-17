export const CAPTION_HEAD_START_SEC = 0.75

export interface ResolveTimestampParams {
  segment: Element | null
  getSegmentTime: (segment: Element) => number | undefined
  currentTime: number
  headStartSec?: number
}

export function resolveTimestamp({
  segment,
  getSegmentTime,
  currentTime,
  headStartSec = CAPTION_HEAD_START_SEC,
}: ResolveTimestampParams): number {
  const recorded = segment ? getSegmentTime(segment) : undefined
  return Math.max(0, (recorded ?? currentTime) - headStartSec)
}
