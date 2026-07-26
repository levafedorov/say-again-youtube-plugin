import { describe, it, expect, vi, beforeEach } from 'vitest'
import {
  createEmbeddedPlayer,
  isFatalPlayerError,
  relayOrigin,
  RELAY_CHANNEL,
  type PlayerEvent,
} from './embedded-player'

const ORIGIN = 'https://backend.example'

function harness(origin: string = ORIGIN) {
  const posted: Array<{ msg: Record<string, unknown>; target: string }> = []
  const iframe = {
    contentWindow: {
      postMessage: (msg: Record<string, unknown>, target: string) => posted.push({ msg, target }),
    },
  } as unknown as HTMLIFrameElement

  let handler: ((ev: MessageEvent) => void) | null = null
  const win = {
    addEventListener: (_t: string, cb: unknown) => {
      handler = cb as (ev: MessageEvent) => void
    },
    removeEventListener: () => {
      handler = null
    },
  } as unknown as Window

  const events: PlayerEvent[] = []
  const player = createEmbeddedPlayer(iframe, (e) => events.push(e), { origin, window: win })

  const deliver = (origin: string, data: unknown) => handler?.({ origin, data } as MessageEvent)
  return { posted, events, player, deliver, hasHandler: () => handler !== null }
}

describe('createEmbeddedPlayer — commands', () => {
  let h: ReturnType<typeof harness>
  beforeEach(() => {
    h = harness()
  })

  it('sends load / play / pause / seek / stop on the relay channel, to the relay origin', () => {
    h.player.load('abc123', 42)
    h.player.play()
    h.player.pause()
    h.player.seek(7)
    h.player.stop()

    expect(h.posted.map((p) => p.msg.type)).toEqual(['load', 'play', 'pause', 'seek', 'stop'])
    expect(h.posted.every((p) => p.msg.channel === RELAY_CHANNEL)).toBe(true)
    // Never '*' — the relay is a known origin, and the card sits on a page full of frames.
    expect(h.posted.every((p) => p.target === ORIGIN)).toBe(true)
    expect(h.posted[0].msg).toMatchObject({ videoId: 'abc123', start: 42 })
    expect(h.posted[3].msg).toMatchObject({ seconds: 7 })
  })
})

describe('createEmbeddedPlayer — incoming events', () => {
  let h: ReturnType<typeof harness>
  beforeEach(() => {
    h = harness()
  })

  it('passes through relay and player events', () => {
    h.deliver(ORIGIN, { channel: RELAY_CHANNEL, type: 'relay-ready' })
    h.deliver(ORIGIN, { channel: RELAY_CHANNEL, type: 'ready' })
    h.deliver(ORIGIN, { channel: RELAY_CHANNEL, type: 'state', state: 1 })
    expect(h.events.map((e) => e.type)).toEqual(['relay-ready', 'ready', 'state'])
  })

  it('ignores messages from any other origin', () => {
    h.deliver('https://evil.example', { channel: RELAY_CHANNEL, type: 'ready' })
    h.deliver('https://www.youtube.com', { channel: RELAY_CHANNEL, type: 'ready' })
    expect(h.events).toHaveLength(0)
  })

  it('ignores messages that are not ours, even from the relay origin', () => {
    h.deliver(ORIGIN, { type: 'ready' })
    h.deliver(ORIGIN, { channel: 'something-else', type: 'ready' })
    h.deliver(ORIGIN, null)
    h.deliver(ORIGIN, 'a string')
    expect(h.events).toHaveLength(0)
  })

  it('stops listening after destroy, so a closed card cannot keep reacting', () => {
    h.player.destroy()
    expect(h.hasHandler()).toBe(false)
  })
})

describe('createEmbeddedPlayer — a relay URL that did not parse', () => {
  // A misconfigured build leaves no origin. Degrading to "accept anyone, post to '*'"
  // would be the dangerous reading of that: the card renders inside youtube.com, among
  // frames nobody here controls. The player stays inert instead, and the card falls back
  // to text only (AC-18, DD-27).
  let h: ReturnType<typeof harness>
  beforeEach(() => {
    h = harness('')
  })

  it('never listens, so a stray frame cannot pose as the relay', () => {
    expect(h.hasHandler()).toBe(false)
    h.deliver('https://evil.example', { channel: RELAY_CHANNEL, type: 'ready' })
    expect(h.events).toHaveLength(0)
  })

  it('never sends a command, so nothing is broadcast to an unknown document', () => {
    h.player.load('abc123', 42)
    h.player.play()
    h.player.seek(7)
    h.player.stop()
    expect(h.posted).toHaveLength(0)
  })
})

describe('isFatalPlayerError', () => {
  it('treats the documented refusals AND the two undocumented ones as final', () => {
    // 152 / 153 are what the feasibility spike measured for youtube.com and
    // chrome-extension:// parents — undocumented, but decisive.
    for (const code of ['2', '5', '100', '101', '150', '152', '153', 'bridge']) {
      expect(isFatalPlayerError(code)).toBe(true)
    }
  })

  it('does not treat an unknown code as final — the ready timeout decides instead', () => {
    expect(isFatalPlayerError('999')).toBe(false)
  })
})

describe('relayOrigin', () => {
  it('reduces the relay URL to its origin', () => {
    expect(relayOrigin('https://api.example.com/review-player.html')).toBe('https://api.example.com')
  })

  it('returns an empty string for a malformed URL rather than throwing', () => {
    expect(relayOrigin('not a url')).toBe('')
  })
})
