import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { RestartWait } from './decode.ts'
import { activityStatus, setRestartWaits, useRestartWaits, waitStatus } from './serviceActivity.ts'

describe('service activity', () => {
  it('shows nothing while idle', () => {
    expect(activityStatus({ state: 'idle' })).toBeUndefined()
  })

  it('maps applying and restarting to pending statuses', () => {
    expect(activityStatus({ state: 'applying' })).toEqual({
      tone: 'pending',
      text: 'Applying configuration',
    })
    expect(activityStatus({ state: 'restarting', services: [] })).toEqual({
      tone: 'pending',
      text: 'Restarting services',
    })
    expect(activityStatus({ state: 'restarting', services: ['mmdvm-host'] })).toEqual({
      tone: 'pending',
      text: 'Restarting service',
      detail: 'mmdvm-host',
    })
    expect(
      activityStatus({ state: 'restarting', services: ['mmdvm-host', 'dmr-gateway'] }),
    ).toEqual({
      tone: 'pending',
      text: 'Restarting services',
      detail: 'mmdvm-host, dmr-gateway',
    })
  })

  const wait = (over: Partial<RestartWait> = {}): RestartWait => ({
    job: 'apply',
    services: ['mmdvm-host', 'dmrgateway'],
    modes: ['DMR'],
    since: 1_000,
    until: 1_600,
    ...over,
  })
  const iso = (iso: string) => `at ${iso}`

  it('shows nothing without waits', () => {
    expect(waitStatus([], iso)).toBeUndefined()
  })

  it('names the modes, the services and the latest give-up time (#179)', () => {
    expect(waitStatus([wait()], iso)).toEqual({
      tone: 'pending',
      text: 'Waiting for the call on DMR to end before restarting MMDVM-Host, DMRGateway.',
      detail: 'The hotspot waits until at 1970-01-01T00:26:40.000Z at most.',
    })
    const two = waitStatus(
      [wait(), wait({ job: 'dmr_ids', services: ['mmdvm-host', 'something-new'], modes: ['YSF', 'DMR'], until: 2_000 })],
      iso,
    )
    expect(two?.text).toBe('Waiting for the call on DMR, YSF to end before restarting MMDVM-Host, DMRGateway, something-new.')
    expect(two?.detail).toBe('The hotspot waits until at 1970-01-01T00:33:20.000Z at most.')
    expect(waitStatus([wait({ modes: [] })], iso)?.text).toBe('Waiting for calls to end before restarting MMDVM-Host, DMRGateway.')
  })

  it('keeps the waits in a store that components follow', () => {
    const { result } = renderHook(() => useRestartWaits())
    expect(result.current).toEqual([])
    const list = [wait()]
    act(() => setRestartWaits(list))
    expect(result.current).toBe(list)
    act(() => setRestartWaits([]))
    expect(result.current).toEqual([])
    // Empty again: the same list, no render.
    const before = result.current
    act(() => setRestartWaits([]))
    expect(result.current).toBe(before)
  })
})
