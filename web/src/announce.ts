// Announcing new calls to screen readers (#313, docs/ux.md "Announcing new
// calls"): an opt-in display preference. When it is on, one polite live
// region (CallAnnouncer.tsx) says who started a call, on which mode and to
// which target: never the on-air timer, never any other stream update. This
// module is the part without React: which calls are new, the rate limit
// that coalesces a burst into one summary, and the words.
import type { Call } from './feed.ts'
import { t } from './i18n/index.ts'
import { createPref, type PrefStorage } from './prefs/store.ts'

export const ANNOUNCE_KEY = 'ferrospot.announce'

/** At most one announcement this often; calls in between are summarised. */
export const ANNOUNCE_INTERVAL_MS = 10_000

/** A held call (rate limit, typing) older than this is dropped unsaid: by
 * then "AB0SIM on DMR" would sound like it is on air now. */
export const ANNOUNCE_MAX_AGE_MS = 30_000

/** How often to look again while a held call waits for the typing to stop. */
export const TYPING_RECHECK_MS = 1_000

/** The region empties this long after an announcement, so the stale text
 * isn't found again when reading the page. */
export const ANNOUNCE_CLEAR_MS = 5_000

/** Off by default; stored as `on`, removed when off. */
export const createAnnouncePref = (storage?: () => PrefStorage) =>
  createPref<boolean>({
    key: ANNOUNCE_KEY,
    parse: (stored) => stored === 'on',
    serialize: (on) => (on ? 'on' : null),
    storage,
  })

export const announcePref = createAnnouncePref()

/** What makes a call itself (`sameCall` in events.ts). */
const callKey = (c: Call) => `${c.mode}|${c.slot ?? ''}|${c.started}|${c.from}`

/** The calls in `calls` (newest first) that are on air and weren't in
 * `seen`, oldest first, and the keys to remember for the next frame. A call
 * first seen already ended (it started while the page was away) is never
 * announced; nor is anything in the first frame (`seen` undefined), so
 * loading the page or turning the setting on says nothing. */
export function newCalls(
  calls: readonly Call[],
  seen: ReadonlySet<string> | undefined,
): { started: Call[]; seen: Set<string> } {
  const keys = new Set(calls.map(callKey))
  if (!seen) return { started: [], seen: keys }
  const started = calls.filter((c) => c.state === 'start' && !seen.has(callKey(c))).reverse()
  return { started, seen: keys }
}

export interface Held {
  call: Call
  /** When it was heard here (ms). */
  at: number
}

export interface Announcer {
  /** When the last announcement was made (ms). */
  last?: number
  /** Calls waiting for the rate limit or the typing, oldest first. */
  held: readonly Held[]
}

export interface Step {
  state: Announcer
  /** What to say now: the newest call and how many more came with it. */
  say?: { call: Call; more: number }
  /** When to try again (ms), while calls are held. */
  wakeAt?: number
}

export const IDLE: Announcer = { held: [] }

/** Say what is held if the rate limit and the typing allow it; otherwise
 * keep holding it and say when to look again. */
export function attempt(state: Announcer, now: number, typing: boolean): Step {
  const held = state.held.filter((h) => now - h.at <= ANNOUNCE_MAX_AGE_MS)
  if (held.length === 0) return { state: { ...state, held } }
  if (typing) return { state: { ...state, held }, wakeAt: now + TYPING_RECHECK_MS }
  if (state.last !== undefined && now - state.last < ANNOUNCE_INTERVAL_MS)
    return { state: { ...state, held }, wakeAt: state.last + ANNOUNCE_INTERVAL_MS }
  // `held` isn't empty here.
  return { state: { last: now, held: [] }, say: { call: held.at(-1)!.call, more: held.length - 1 } }
}

/** `attempt` after the calls that just started. */
export const offer = (state: Announcer, started: readonly Call[], now: number, typing: boolean): Step =>
  attempt({ ...state, held: [...state.held, ...started.map((call) => ({ call, at: now }))] }, now, typing)

const NOT_TYPING = new Set(['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'])

/** Whether focus is where the user types (a text field, a text area, an
 * editable region): announcements wait so they never cut into the echo of
 * their own keys. */
export function isTyping(el: Element | null): boolean {
  if (el instanceof HTMLTextAreaElement) return true
  if (el instanceof HTMLInputElement) return !NOT_TYPING.has(el.type)
  return el instanceof HTMLElement && el.isContentEditable === true
}

/** The callsign one character at a time ("A B 0 S I M"): read as a word,
 * "AB0SIM" comes out as nonsense ("ab-zero-sim") in most voices, and an
 * `aria-label` can't fix it, because live regions read their text, not the
 * labels inside them (and ARIA forbids one on a plain span). Only the first
 * word, at most 12 characters: a talker alias can carry a whole sentence. */
export function spellCallsign(callsign: string): string {
  const [word = ''] = callsign.trim().split(/\s+/)
  return [...word].slice(0, 12).join(' ')
}

/** "A B 0 S I M on DMR, TG 91", with "and 2 more calls" for a burst. Mode
 * and target names are never translated (docs/i18n.md rule 7). */
export function announcement({ call, more }: { call: Call; more: number }): string {
  const callsign = spellCallsign(call.from)
  const target = call.to.trim()
  return target
    ? t('announce.call', { callsign, mode: call.mode, target, more })
    : t('announce.callNoTarget', { callsign, mode: call.mode, more })
}
