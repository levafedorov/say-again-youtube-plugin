import { onScopeDispose, ref, type Ref } from 'vue'
import type { VideoPlayerAdapter } from '../adapters/video-player-adapter'

// Segment playback over the player (T-53), shared by the capture popup (a captured
// fragment, App.vue), the strip's control-bar pill (the whole current line) and the deck
// (a saved card). Two modes:
//   • replay(a, b): play [a, b) ONCE, then PAUSE — the user resumes when they want. A
//     replay pauses a hair BEFORE b (END_GUARD) so the clock stays inside the segment's
//     line: the strip keeps that line current with its last word highlighted, instead of
//     flipping to the next line (a segment's end IS the next cue's start).
//   • loop(a, b): repeat [a, b) with a silent gap the same length as the segment (so you
//     can shadow it out loud), pausing AT b (the caller pins the strip's display).
// `active` is true while replaying OR looping — the playback is "ours", used to suppress
// hover-to-pause (an active loop/replay must not be interrupted by hovering the subs).
// `looping` is true only in loop mode (drives the Loop button's lit state). Both auto-stop
// on scope dispose so neither the rAF nor the gap timer leaks.
const END_GUARD_SEC = 0.06
// A segment must play at least this long before the guarded pause point — otherwise a very
// short selection (a word whose next word starts < END_GUARD later) would pause on frame 1
// and play nothing.
const MIN_PLAY_SEC = 0.15
// Wall-clock ceiling on ONE play pass, beyond its expected length: if the clock never
// reaches the pause point within this window the video ended, stalled, or the user paused
// it — release ownership so it can't strand `active` (and thus the hover-to-pause
// suppression) true forever.
const SAFETY_SLACK_MS = 1500

export function useLoop(
  adapter: Pick<VideoPlayerAdapter, 'getCurrentTime' | 'seekTo' | 'pause' | 'play' | 'getPlaybackRate'>,
): {
  active: Ref<boolean>
  looping: Ref<boolean>
  // replay/loop return false when the player video is missing (seekTo failed) so the
  // caller can surface a non-blocking replay error, exactly as the old direct seek did.
  replay: (startSec: number, endSec: number) => boolean
  loop: (startSec: number, endSec: number) => boolean
  toggleLoop: (startSec: number, endSec: number) => void
  stop: (opts?: { resume?: boolean }) => void
} {
  const active = ref(false)
  const looping = ref(false)
  let mode: 'replay' | 'loop' | null = null
  let raf = 0
  let startSec = 0
  let endSec = 0
  // The clock point (sec) at which the current pass pauses — guarded a hair before the end
  // but never before MIN_PLAY_SEC of playback.
  let pausePoint = 0
  // While `inGap` (loop only) we're in the silent pause between repetitions — the rAF
  // keeps running but doesn't re-trigger the pause; the gap timer resumes playback.
  let inGap = false
  let gapTimer: ReturnType<typeof setTimeout> | null = null
  // Bounds a single play pass (see SAFETY_SLACK_MS); armed when a pass starts, cleared when
  // it reaches the pause point, re-armed each loop repetition.
  let safetyTimer: ReturnType<typeof setTimeout> | null = null

  function clearGap() {
    if (gapTimer) {
      clearTimeout(gapTimer)
      gapTimer = null
    }
    inGap = false
  }

  function clearSafety() {
    if (safetyTimer) {
      clearTimeout(safetyTimer)
      safetyTimer = null
    }
  }

  // Real (wall-clock) ms to play the segment at the CURRENT playback rate: getCurrentTime()
  // advances at the rate, so a 3s segment at 0.5× takes 6s of real time. Timers are
  // real-time, so any real-time budget (the safety net, the loop's silent gap) must divide
  // the nominal length by the rate — otherwise slow playback trips the safety mid-segment.
  function segmentRealMs(): number {
    const rate = adapter.getPlaybackRate() || 1
    return Math.max(0, (endSec - startSec) * 1000) / rate
  }

  function armSafety() {
    clearSafety()
    safetyTimer = setTimeout(
      () => {
        safetyTimer = null
        // The clock never reached the pause point in time — the video ended/stalled or the
        // user paused it themselves. Give up ownership (don't resume: if the user paused,
        // leave it paused; if it ended, there's nothing to resume).
        if (active.value && !inGap) stop()
      },
      segmentRealMs() + SAFETY_SLACK_MS,
    )
  }

  function cancelRaf() {
    if (raf) {
      cancelAnimationFrame(raf)
      raf = 0
    }
  }

  function tick() {
    if (!active.value) return
    // Pause at `pausePoint` — a hair before the boundary (both modes) so the clock, and
    // thus the strip's live line + karaoke, stays inside the segment, resting on its LAST
    // word rather than ticking onto the first word of what follows.
    if (!inGap && adapter.getCurrentTime() >= pausePoint) {
      adapter.pause()
      clearSafety() // reached the end cleanly — this pass no longer needs the safety net
      if (mode === 'replay') {
        // Play once → stop, leaving the video PAUSED at the segment end (the user resumes).
        active.value = false
        mode = null
        cancelRaf()
        return
      }
      // Loop: hold a silent gap the same REAL length as the segment took to play (rate-
      // scaled), then replay from the start.
      inGap = true
      gapTimer = setTimeout(
        () => {
          gapTimer = null
          inGap = false
          if (active.value) {
            adapter.seekTo(startSec) // seekTo also plays
            armSafety() // a fresh play pass
          }
        },
        segmentRealMs(),
      )
    }
    raf = requestAnimationFrame(tick)
  }

  function begin(s: number, e: number, m: 'replay' | 'loop'): boolean {
    clearGap()
    clearSafety()
    cancelRaf()
    // Seek FIRST: a false return means there's no player video, so don't enter the active
    // state — let the caller show the replay error (parity with the old direct seek).
    if (!adapter.seekTo(s)) return false // seekTo also plays
    startSec = s
    endSec = e
    // Never pause before MIN_PLAY_SEC of playback, so a segment shorter than END_GUARD
    // still plays instead of pausing on frame 1.
    pausePoint = Math.max(s + MIN_PLAY_SEC, e - END_GUARD_SEC)
    mode = m
    active.value = true
    looping.value = m === 'loop'
    armSafety()
    raf = requestAnimationFrame(tick)
    return true
  }

  function replay(s: number, e: number): boolean {
    return begin(s, e, 'replay')
  }

  function loop(s: number, e: number): boolean {
    return begin(s, e, 'loop')
  }

  // Toggle the continuous loop: a second press stops it AND resumes playback (turning the
  // loop off should let the video continue, never strand it paused in a gap).
  function toggleLoop(s: number, e: number) {
    if (looping.value) stop({ resume: true })
    else loop(s, e)
  }

  function stop(opts: { resume?: boolean } = {}) {
    const wasActive = active.value
    active.value = false
    looping.value = false
    mode = null
    clearGap()
    clearSafety()
    cancelRaf()
    // Resume only when asked (the user turned a loop off) — programmatic stops (selection
    // change, strip yielding, unmount) must leave the paused/playing state as-is.
    if (opts.resume && wasActive) adapter.play()
  }

  onScopeDispose(() => stop())

  return { active, looping, replay, loop, toggleLoop, stop }
}
