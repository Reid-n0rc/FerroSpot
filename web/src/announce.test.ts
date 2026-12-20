// Announcing new calls (#313): which calls are new, the rate limit that
// coalesces bursts, the typing hold and the words.
import { afterEach, describe, expect, it } from 'vitest'
import {
  ANNOUNCE_INTERVAL_MS,
  ANNOUNCE_KEY,
  ANNOUNCE_MAX_AGE_MS,
  announcement,
  attempt,
  createAnnouncePref,
  IDLE,
  isTyping,
  newCalls,
  offer,
  spellCallsign,
  TYPING_RECHECK_MS,
} from './announce.ts'
import type { Call } from './feed.ts'

const call = (from: string, over: Partial<Call> = {}): Call => ({
  mode: 'DMR',
  source: 'network',
  slot: 2,
  from,
  to: 'TG 91',
  started: '2026-12-19T10:00:00Z',
  state: 'start',
  ...over,
})

describe('newCalls', () => {
  it('says nothing about the first frame: the page loading or the setting turned on', () => {
    const { started, seen } = newCalls([call('AB0SIM')], undefined)
    expect(started).toEqual([])
    expect(seen.size).toBe(1)
  })

  it('finds calls that started since the last frame, oldest first', () => {
    const a = call('AB0SIM')
    const { seen } = newCalls([a], undefined)
    const b = call('KC0XYZ', { started: '2026-12-19T10:00:05Z' })
    const c = call('W1AW', { started: '2026-12-19T10:00:06Z', mode: 'YSF', slot: undefined })
    expect(newCalls([c, b, a], seen).started).toEqual([b, c])
  })

  it('ignores updates to a known call (its end, its timer) and calls first seen ended', () => {
    const a = call('AB0SIM')
    const { seen } = newCalls([a], undefined)
    const ended = { ...a, state: 'end', duration_s: 4 }
    const late = call('KC0XYZ', { started: '2026-12-19T10:00:01Z', state: 'end', duration_s: 1 })
    expect(newCalls([late, ended], seen).started).toEqual([])
  })

  it('tells the same caller calling again apart by its start', () => {
    const a = call('AB0SIM')
    const { seen } = newCalls([{ ...a, state: 'end' }], undefined)
    const again = call('AB0SIM', { started: '2026-12-19T10:01:00Z' })
    expect(newCalls([again, { ...a, state: 'end' }], seen).started).toEqual([again])
  })
})

describe('the rate limit', () => {
  const a = call('AB0SIM')
  const b = call('KC0XYZ')
  const c = call('W1AW')

  it('says the first call at once', () => {
    const step = offer(IDLE, [a], 1_000, false)
    expect(step.say).toEqual({ call: a, more: 0 })
    expect(step.state).toEqual({ last: 1_000, held: [] })
    expect(step.wakeAt).toBeUndefined()
  })

  it('coalesces a burst into one summary when the interval is up', () => {
    let step = offer(IDLE, [a], 0, false)
    step = offer(step.state, [b], 2_000, false)
    expect(step.say).toBeUndefined()
    expect(step.wakeAt).toBe(ANNOUNCE_INTERVAL_MS)
    step = offer(step.state, [c], 4_000, false)
    expect(step.say).toBeUndefined()
    expect(step.wakeAt).toBe(ANNOUNCE_INTERVAL_MS)
    step = attempt(step.state, ANNOUNCE_INTERVAL_MS, false)
    expect(step.say).toEqual({ call: c, more: 1 })
    expect(step.state).toEqual({ last: ANNOUNCE_INTERVAL_MS, held: [] })
  })

  it('summarises calls arriving in one frame as the newest and a count', () => {
    expect(offer(IDLE, [a, b, c], 0, false).say).toEqual({ call: c, more: 2 })
  })

  it('never says more than one announcement per interval', () => {
    let state = IDLE
    const said: number[] = []
    for (let now = 0; now < 60_000; now += 1_500) {
      const step = offer(state, [call(`N${now}`)], now, false)
      state = step.state
      if (step.say) said.push(now)
    }
    for (let i = 1; i < said.length; i++) expect(said[i]! - said[i - 1]!).toBeGreaterThanOrEqual(ANNOUNCE_INTERVAL_MS)
    expect(said.length).toBeGreaterThan(1)
  })

  it('has nothing to do with nothing held', () => {
    expect(attempt(IDLE, 0, false)).toEqual({ state: { held: [] } })
  })
})

describe('typing', () => {
  const a = call('AB0SIM')

  it('holds announcements while the user types and says them once they stop', () => {
    let step = offer(IDLE, [a], 0, true)
    expect(step.say).toBeUndefined()
    expect(step.wakeAt).toBe(TYPING_RECHECK_MS)
    step = attempt(step.state, 5_000, true)
    expect(step.wakeAt).toBe(5_000 + TYPING_RECHECK_MS)
    step = attempt(step.state, 6_000, false)
    expect(step.say).toEqual({ call: a, more: 0 })
  })

  it('drops held calls once they are too old to sound current', () => {
    const step = offer(IDLE, [a], 0, true)
    expect(attempt(step.state, ANNOUNCE_MAX_AGE_MS + 1, false)).toEqual({ state: { held: [] } })
  })

  it('counts text fields, text areas and editable regions as typing, not buttons or checkboxes', () => {
    const el = (html: string) => {
      document.body.innerHTML = html
      return document.body.firstElementChild
    }
    expect(isTyping(el('<input>'))).toBe(true)
    expect(isTyping(el('<input type="search">'))).toBe(true)
    expect(isTyping(el('<textarea></textarea>'))).toBe(true)
    const editable = el('<div contenteditable="true"></div>') as HTMLElement
    // jsdom has no isContentEditable.
    Object.defineProperty(editable, 'isContentEditable', { value: true })
    expect(isTyping(editable)).toBe(true)
    expect(isTyping(el('<input type="checkbox">'))).toBe(false)
    expect(isTyping(el('<button>Go</button>'))).toBe(false)
    expect(isTyping(el('<select></select>'))).toBe(false)
    expect(isTyping(null)).toBe(false)
    document.body.innerHTML = ''
  })
})

describe('the words', () => {
  it('spells the callsign so it is not read as a word', () => {
    expect(spellCallsign('AB0SIM')).toBe('A B 0 S I M')
    expect(spellCallsign('  NZ0P/M ')).toBe('N Z 0 P / M')
    expect(spellCallsign('3100123')).toBe('3 1 0 0 1 2 3')
  })

  it('spells only the first word of a talker alias, at most 12 characters', () => {
    expect(spellCallsign('NZ0P Derek on the air')).toBe('N Z 0 P')
    expect(spellCallsign('ABCDEFGHIJKLMNOP')).toBe('A B C D E F G H I J K L')
    expect(spellCallsign('')).toBe('')
  })

  it('says the caller, mode and target, and how many more came with it', () => {
    expect(announcement({ call: call('AB0SIM'), more: 0 })).toBe('A B 0 S I M on DMR, TG 91')
    expect(announcement({ call: call('AB0SIM'), more: 1 })).toBe('A B 0 S I M on DMR, TG 91, and 1 more call')
    expect(announcement({ call: call('W1AW', { mode: 'YSF', to: 'ALL' }), more: 3 })).toBe(
      'W 1 A W on YSF, ALL, and 3 more calls',
    )
  })

  it('leaves out a missing target', () => {
    expect(announcement({ call: call('AB0SIM', { mode: 'M17', to: ' ' }), more: 0 })).toBe('A B 0 S I M on M17')
    expect(announcement({ call: call('AB0SIM', { mode: 'M17', to: '' }), more: 1 })).toBe(
      'A B 0 S I M on M17, and 1 more call',
    )
    expect(announcement({ call: call('AB0SIM', { mode: 'M17', to: '' }), more: 2 })).toBe(
      'A B 0 S I M on M17, and 2 more calls',
    )
  })
})

describe('the setting', () => {
  afterEach(() => window.localStorage.clear())

  it('is off by default and kept as "on" only while on', () => {
    const pref = createAnnouncePref()
    expect(pref.get()).toBe(false)
    pref.set(true)
    expect(window.localStorage.getItem(ANNOUNCE_KEY)).toBe('on')
    pref.set(false)
    expect(window.localStorage.getItem(ANNOUNCE_KEY)).toBeNull()
    window.localStorage.setItem(ANNOUNCE_KEY, 'yes please')
    expect(createAnnouncePref().get()).toBe(false)
  })
})
