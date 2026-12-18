// The app's one connection to the hotspot (#111): the live feed, shared by
// every component that shows it, and whether the hotspot can be reached at
// all. The site shell subscribes on every page, so the "lost contact" banner
// works everywhere and the dashboard finds the feed already open.
import { useSyncExternalStore } from 'react'
import { getHealth } from './api.ts'
import { isReachable, reportContact, subscribeContact } from './contact.ts'
import { STREAM_URL, type Feed } from './feed.ts'
import { shareSnapshot } from './share.ts'
import { openStatusStream, retryDelay, type StreamControl } from './stream.ts'

/** How long contact must be lost before the banner shows, so a blip on the
 * Wi-Fi doesn't flash it. */
export const GRACE_MS = 2_000

interface State {
  feed: Feed
  /** Contact lost for at least `GRACE_MS`. */
  lost: boolean
}

const INITIAL: State = { feed: { stream: 'connecting' }, lost: false }

let state: State = INITIAL
const listeners = new Set<() => void>()
let stream: StreamControl | undefined
let stopContact: (() => void) | undefined
let graceTimer: ReturnType<typeof setTimeout> | undefined
let probeTimer: ReturnType<typeof setTimeout> | undefined
let probing = false
let probeAttempt = 0
/** The feed failed and has not opened since. A reconnect attempt
 * (`connecting`) does not clear it: only `open` or a frame does. */
let feedDown = false

function set(next: Partial<State>) {
  state = { ...state, ...next }
  listeners.forEach((fn) => fn())
}

const contactLost = () => feedDown || !isReachable()

/** Show the banner once contact has been lost for `GRACE_MS`; hide it as
 * soon as contact is back. */
function update() {
  if (!contactLost()) {
    clearTimeout(graceTimer)
    graceTimer = undefined
    if (state.lost) set({ lost: false })
  } else if (!state.lost && graceTimer === undefined) {
    // update() runs on every change and clears this when contact is back.
    graceTimer = setTimeout(() => {
      graceTimer = undefined
      set({ lost: true })
    }, GRACE_MS)
  }
  if (isReachable()) {
    clearTimeout(probeTimer)
    probeTimer = undefined
    probeAttempt = 0
  } else {
    scheduleProbe()
  }
}

/** While the API can't be reached, ask for its health with backoff until it
 * answers (the feed has its own reconnect in stream.ts). */
function scheduleProbe(delay = retryDelay(probeAttempt)) {
  if (probing || probeTimer !== undefined || stream === undefined) return
  probeTimer = setTimeout(probe, delay)
}

function probe() {
  probeTimer = undefined
  probing = true
  probeAttempt++
  getHealth()
    .catch(() => {})
    .finally(() => {
      probing = false
      // api.ts reported the outcome; still unreachable means try again later.
      if (!isReachable()) scheduleProbe()
    })
}

function start() {
  // A late reply from before the last stop may have left this false.
  reportContact(true)
  stopContact = subscribeContact(update)
  stream = openStatusStream(STREAM_URL, {
    snapshot: (frame) => {
      feedDown = false
      reportContact(true)
      // Keep the last frame's objects for unchanged parts, so unchanged cards
      // and rows skip their render (share.ts, #154).
      const prev = state.feed
      const snapshot = shareSnapshot(prev.snapshot, frame)
      if (prev.stream !== 'open' || prev.snapshot !== snapshot || prev.unreadable) {
        set({ feed: { stream: 'open', snapshot } })
      }
      update()
    },
    unreadable: () => set({ feed: { ...state.feed, unreadable: true } }),
    state: (s) => {
      if (s === 'error') feedDown = true
      if (s === 'open') {
        feedDown = false
        reportContact(true)
      }
      set({ feed: { ...state.feed, stream: s } })
      update()
    },
  })
}

function stop() {
  stream?.close()
  stream = undefined
  stopContact?.()
  clearTimeout(graceTimer)
  clearTimeout(probeTimer)
  graceTimer = probeTimer = undefined
  probing = false
  probeAttempt = 0
  feedDown = false
  state = INITIAL
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn)
  if (listeners.size === 1) start()
  return () => {
    listeners.delete(fn)
    if (listeners.size === 0) stop()
  }
}

/** Try to reach the hotspot now instead of waiting for the next retry. */
export function retryNow(): void {
  stream?.retryNow()
  if (!isReachable() && !probing) {
    clearTimeout(probeTimer)
    probeTimer = undefined
    scheduleProbe(0)
  }
}

/** The live feed (status stream), shared by the whole app. */
export function useStatusFeed(): Feed {
  return useSyncExternalStore(subscribe, () => state.feed)
}

/** Whether contact with the hotspot has been lost (after the grace period). */
export function useConnectionLost(): boolean {
  return useSyncExternalStore(subscribe, () => state.lost)
}
