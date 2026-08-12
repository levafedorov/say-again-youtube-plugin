import { storage } from 'wxt/storage'
import { PENDING_CARD_REPLAY_TTL_MS } from '../tuning'

// One-shot reload-surviving handoff for cross-video deck replay (Story 8.2, DD-17).
// Cross-video "play again" keeps the full page reload (navigateTo + ?t=), so the
// "reopen this card on the destination" intent cannot live in memory (the in-memory
// pending-upgrade pattern dies with the page). It is written here — awaited BEFORE
// navigation — and consumed on content-script mount.
//
// The TTL that drops a stale record is tuned in lib/tuning.ts (§9).
export interface PendingCardReplay {
  cardId: string
  videoId: string
  setAt: number // ms since epoch — stale records are dropped (TTL below)
}

const pendingItem = storage.defineItem<PendingCardReplay | null>('local:pendingCardReplay', {
  fallback: null,
  version: 1,
  migrations: {
    // v1 baseline; no migration steps yet.
  },
})

export function setPendingCardReplay(rec: PendingCardReplay): Promise<void> {
  return pendingItem.setValue(rec)
}

// One-shot consume: the record is ALWAYS cleared first (even when the checks then
// drop it), so it can never fire twice; it is returned only when it targets the
// mounted video and is younger than the TTL. A plain reload of a video therefore
// never spontaneously reopens a card (AC-77).
export async function consumePendingCardReplay(
  videoId: string | null,
  now: number = Date.now(),
): Promise<PendingCardReplay | null> {
  const rec = await pendingItem.getValue()
  if (!rec) return null
  await pendingItem.setValue(null)
  if (!videoId || rec.videoId !== videoId) return null
  if (now - rec.setAt >= PENDING_CARD_REPLAY_TTL_MS) return null
  return rec
}
