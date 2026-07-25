// The review card's player bridge (Epic 12, DD-27, FR39, A-21).
//
// The card frames the backend's relay page; this module is the extension half of the
// conversation with it. It never talks to YouTube directly — it cannot: YouTube refuses
// to play its embed when the parent document is youtube.com or a chrome-extension:// page
// (docs/temp/review-embedded-player-feasibility.md).
import { REVIEW_RELAY_URL } from '../config'

export const RELAY_CHANNEL = 'sayagain-review-player'

/**
 * How long the card waits for the relay AND the player to report ready before giving
 * up and rendering text only (AC-18). Generous enough for a cold embed on a slow line,
 * short enough that a dead relay does not hold the learner up.
 */
export const PLAYER_READY_TIMEOUT_MS = 6000

export const RELAY_URL = REVIEW_RELAY_URL

/** The relay's origin — the only origin whose messages we accept. */
export function relayOrigin(url: string = RELAY_URL): string {
  try {
    return new URL(url).origin
  } catch {
    return ''
  }
}

export type PlayerEvent =
  | { type: 'relay-ready' }
  | { type: 'ready' }
  | { type: 'state'; state: number }
  | { type: 'progress'; state: number; time: number }
  | { type: 'error'; code: string }

export interface EmbeddedPlayerHandle {
  /** Point the player at a card's moment and start it. */
  load(videoId: string, startSeconds: number): void
  play(): void
  pause(): void
  seek(seconds: number): void
  /** Tear the player down so no audio survives the card/sheet closing. */
  stop(): void
  destroy(): void
}

/** YouTube's player states, for the few we actually branch on. */
export const PLAYER_STATE = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3 } as const

/**
 * Wire an iframe pointing at the relay to a callback, and return the command handle.
 * Deliberately framework-free so it can be unit-tested without mounting a component.
 */
export function createEmbeddedPlayer(
  iframe: HTMLIFrameElement,
  onEvent: (event: PlayerEvent) => void,
  options: { origin?: string; window?: Window } = {},
): EmbeddedPlayerHandle {
  const origin = options.origin ?? relayOrigin()
  const win = options.window ?? window

  const onMessage = (ev: MessageEvent) => {
    // Origin check first: the card lives on a page full of other frames.
    if (origin && ev.origin !== origin) return
    const data = ev.data as (PlayerEvent & { channel?: string }) | null
    if (!data || data.channel !== RELAY_CHANNEL || !data.type) return
    onEvent(data)
  }
  win.addEventListener('message', onMessage)

  const send = (msg: Record<string, unknown>) => {
    iframe.contentWindow?.postMessage({ ...msg, channel: RELAY_CHANNEL }, origin || '*')
  }

  return {
    load: (videoId, startSeconds) => send({ type: 'load', videoId, start: startSeconds }),
    play: () => send({ type: 'play' }),
    pause: () => send({ type: 'pause' }),
    seek: (seconds) => send({ type: 'seek', seconds }),
    stop: () => send({ type: 'stop' }),
    destroy: () => win.removeEventListener('message', onMessage),
  }
}

/**
 * Error codes that mean "this video will never play here". 2/5/100/101/150 are
 * YouTube's documented ones; 152/153 are the undocumented refusals the spike measured
 * (embedded inside youtube.com / inside an extension page). `bridge` is ours, for a
 * relay that loaded but could not reach the player.
 */
const FATAL_CODES = new Set(['2', '5', '100', '101', '150', '152', '153', 'bridge'])

export function isFatalPlayerError(code: string): boolean {
  return FATAL_CODES.has(code)
}
