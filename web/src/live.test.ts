// The Live pill's states and words (#187).
import { describe, expect, it } from 'vitest'
import { agoText, liveAnnouncement, liveLabel, liveState, liveStatus, skewText } from './live.ts'

const ok = { stale: false, silent: false }

describe('liveState', () => {
  it('is live on an open stream with recent events', () => {
    expect(liveState('open', false, ok)).toBe('live')
  })
  it('goes stale, then offline', () => {
    expect(liveState('open', false, { stale: true, silent: false })).toBe('stale')
    expect(liveState('open', false, { stale: true, silent: true })).toBe('offline')
    expect(liveState('open', true, ok)).toBe('offline')
  })
  it('reconnects within the grace period, and connects at first', () => {
    expect(liveState('error', false, ok)).toBe('reconnecting')
    expect(liveState('error', false, { stale: true, silent: false })).toBe('reconnecting')
    expect(liveState('connecting', false, ok)).toBe('connecting')
  })
})

describe('words', () => {
  it('counts seconds, then minutes', () => {
    expect(agoText(0)).toBe('0 seconds')
    expect(agoText(1000)).toBe('1 second')
    expect(agoText(-5)).toBe('0 seconds')
    expect(agoText(119_000)).toBe('119 seconds')
    expect(agoText(180_000)).toBe('3 minutes')
  })

  it('gives every state words, a tone and, for problems, a next step', () => {
    expect(liveStatus('live')).toEqual({ tone: 'ok', text: 'Live' })
    expect(liveStatus('stale', 12_000)).toEqual({
      tone: 'warn',
      text: 'Stale',
      detail:
        'No update from the hotspot for 12 seconds; values may be out of date. Wait, or try now.',
    })
    expect(liveStatus('stale').detail).toMatch(/^No update from the hotspot; /)
    expect(liveStatus('offline')).toMatchObject({ tone: 'error', text: 'Offline' })
    expect(liveStatus('reconnecting')).toMatchObject({ tone: 'warn', text: 'Reconnecting' })
    expect(liveStatus('connecting')).toEqual({ tone: 'pending', text: 'Connecting' })
  })

  it('names the pill for screen readers', () => {
    expect(liveLabel('live', 2000)).toBe('Live connection, last update 2 seconds ago')
    expect(liveLabel('live')).toBe('Live connection')
    expect(liveLabel('stale', 11_000)).toBe('Stale connection, last update 11 seconds ago')
    expect(liveLabel('offline', 40_000)).toBe('Offline, last update 40 seconds ago')
    expect(liveLabel('reconnecting')).toBe('Reconnecting')
    expect(liveLabel('connecting', 1000)).toBe('Connecting to the hotspot')
  })

  it('announces going stale and coming back only', () => {
    expect(liveAnnouncement('stale', false)).toMatch(/stale/)
    expect(liveAnnouncement('live', true)).toBe('Connection live again')
    expect(liveAnnouncement('live', false)).toBe('')
    expect(liveAnnouncement('offline', true)).toBe('')
    expect(liveAnnouncement('reconnecting', false)).toBe('')
  })

  it('describes the clock skew', () => {
    expect(skewText()).toBe('Not known yet')
    expect(skewText(400)).toBe('In step with this device')
    expect(skewText(-999)).toBe('In step with this device')
    expect(skewText(2500)).toBe('Hotspot clock 2.5 s ahead of this device')
    expect(skewText(-61_000)).toBe('Hotspot clock 61.0 s behind this device')
    expect(skewText(600_000)).toBe('Hotspot clock 10 min ahead of this device')
  })
})
