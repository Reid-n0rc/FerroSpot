// The app's one connection to the hotspot (#111): the live feed, shared by
// every component that shows it, and whether the hotspot can be reached at
// all. The site shell subscribes on every page, so the "lost contact" banner
// works everywhere and the dashboard finds the feed already open.
//
// The state lives in a small external store (store.ts, #35): components read
// it through selectors, so a dashboard card re-renders only when the fields
// it reads change (`useFeedSlice`), not on every frame.
import { isReachable, reportContact, subscribeContact } from './contact.ts'
import { fetchHealth } from './queries.ts'
import { STREAM_URL, type Feed, type FeedOf, type Snapshot } from './feed.ts'
import { shareSnapshot } from './share.ts'
import { createStore, useStore } from './store.ts'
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

const store = createStore<State>(INITIAL, () => {
  start()
  return stop
})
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
  store.set({ ...store.get(), ...next })
}

const contactLost = () => feedDown || !isReachable()

/** Show the banner once contact has been lost for `GRACE_MS`; hide it as
 * soon as contact is back. */
function update() {
  if (!contactLost()) {
    clearTimeout(graceTimer)
    graceTimer = undefined
    if (store.get().lost) set({ lost: false })
  } else if (!store.get().lost && graceTimer === undefined) {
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
  // Through the query cache: joins the Health card's request if one is in
  // flight, and its answer updates the card.
  void fetchHealth().finally(() => {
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
    snapshot: (snapshot) => {
      feedDown = false
      reportContact(true)
      // Keep the identity of every part that did not change, so selectors
      // over unchanged parts see no change; calls are matched by start time
      // and caller, not position (share.ts, #154).
      const prev = store.get().feed
      const next = shareSnapshot(prev.snapshot, snapshot)
      // A frame equal to the last one, on an open feed, changes nothing.
      if (prev.stream !== 'open' || prev.snapshot !== next || prev.unreadable) {
        set({ feed: { stream: 'open', snapshot: next } })
      }
      update()
    },
    unreadable: () => set({ feed: { ...store.get().feed, unreadable: true } }),
    state: (s) => {
      if (s === 'error') feedDown = true
      if (s === 'open') {
        feedDown = false
        reportContact(true)
      }
      set({ feed: { ...store.get().feed, stream: s } })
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
  // Nobody is subscribed now, so nobody needs telling.
  store.set(INITIAL)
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

const selectFeed = (s: State) => s.feed
const selectLost = (s: State) => s.lost

/** The whole live feed (status stream), shared by the whole app. Re-renders
 * on every frame: cards use `useFeedSlice` instead. */
export function useStatusFeed(): Feed {
  return useStore(store, selectFeed)
}

/** The live feed for code outside React (activity/history.ts). Subscribing
 * keeps the shared connection open, as a mounted component does. */
export const feedSource = {
  get: (): Feed => store.get().feed,
  subscribe: (fn: () => void): (() => void) => store.subscribe(fn),
}

/** Whether contact with the hotspot has been lost (after the grace period). */
export function useConnectionLost(): boolean {
  return useStore(store, selectLost)
}

/** The selector and equality of a slice. Build it once, at module level. */
export interface FeedSlice<K extends keyof Snapshot> {
  select(state: State): FeedOf<K>
  equal(a: FeedOf<K>, b: FeedOf<K>): boolean
}

/** A slice of the feed: the stream state and these snapshot fields. Equal
 * while each field is the same object, which `share` keeps for unchanged
 * parts, so a frame that changes another card's field leaves this one be. */
export function feedSlice<K extends keyof Snapshot>(...keys: K[]): FeedSlice<K> {
  return {
    select({ feed: { snapshot, ...rest } }) {
      if (!snapshot) return rest
      const picked = {} as Pick<Snapshot, K>
      for (const k of keys) if (Object.hasOwn(snapshot, k)) picked[k] = snapshot[k]
      return { ...rest, snapshot: picked }
    },
    equal(a, b) {
      return (
        a.stream === b.stream &&
        a.unreadable === b.unreadable &&
        (a.snapshot === undefined) === (b.snapshot === undefined) &&
        keys.every((k) => Object.is(a.snapshot?.[k], b.snapshot?.[k]))
      )
    },
  }
}

/** The fields of the feed that `slice` names; re-renders only when they
 * (or the stream state) change. */
export function useFeedSlice<K extends keyof Snapshot>(slice: FeedSlice<K>): FeedOf<K> {
  return useStore(store, slice.select, slice.equal)
}
