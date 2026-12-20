// The live region for new calls (#313, announce.ts). Mounted once by the
// app, on every page and in kiosk view; it stays in the page while the
// setting is off (a region added at the moment it speaks is often missed)
// but then never gets any text, and the feed isn't watched at all.
import { useEffect, useState } from 'react'
import {
  ANNOUNCE_CLEAR_MS,
  announcement,
  announcePref,
  attempt,
  IDLE,
  isTyping,
  newCalls,
  offer,
  type Step,
} from './announce.ts'
import { feedSlice, useFeedSlice } from './connection.ts'
import { callsOf, type Call } from './feed.ts'
import { usePref } from './prefs/store.ts'

const CALLS = feedSlice('last_heard')

const typing = () => isTyping(document.activeElement)

/** The announcer's state and timers, outside React: `update` with each
 * frame's calls, `stop` when the setting goes off. `say('')` clears. */
function createLoop(say: (text: string) => void) {
  let seen: Set<string> | undefined
  let state = IDLE
  let wake: ReturnType<typeof setTimeout> | undefined
  let clear: ReturnType<typeof setTimeout> | undefined
  const apply = (step: Step) => {
    state = step.state
    clearTimeout(wake)
    if (step.wakeAt !== undefined) wake = setTimeout(() => apply(attempt(state, Date.now(), typing())), step.wakeAt - Date.now())
    if (step.say) {
      say(announcement(step.say))
      clearTimeout(clear)
      clear = setTimeout(() => say(''), ANNOUNCE_CLEAR_MS)
    }
  }
  return {
    update(calls: readonly Call[]) {
      const next = newCalls(calls, seen)
      seen = next.seen
      if (next.started.length > 0) apply(offer(state, next.started, Date.now(), typing()))
    },
    stop() {
      clearTimeout(wake)
      clearTimeout(clear)
      state = IDLE
      say('')
    },
  }
}

/** Watches the calls while the setting is on. */
function Watcher({ say }: { say: (text: string) => void }) {
  const calls = callsOf(useFeedSlice(CALLS).snapshot)
  const [loop] = useState(() => createLoop(say))
  useEffect(() => loop.update(calls), [loop, calls])
  useEffect(() => () => loop.stop(), [loop])
  return null
}

export default function CallAnnouncer() {
  const [on] = usePref(announcePref)
  const [text, setText] = useState('')
  return (
    <>
      <div className="visually-hidden" role="status" aria-atomic="true" data-testid="call-announcement">
        {text}
      </div>
      {on && <Watcher say={setText} />}
    </>
  )
}
