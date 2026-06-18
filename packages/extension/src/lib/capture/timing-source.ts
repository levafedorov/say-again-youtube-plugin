/**
 * A source of replay timestamps for a subtitle selection. Each prototype
 * implements this differently (DOM word index vs json3 timedtext). The returned
 * value is the final seek time in **seconds**, with any head-start already
 * applied — or `undefined` when the time is unknown, in which case the caller
 * falls back to the player's current time.
 */
export interface CaptionTimingSource {
  getTimeForSelection(range: Range, currentTimeSec: number): number | undefined
  disconnect(): void
}
