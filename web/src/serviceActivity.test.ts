import { describe, expect, it } from 'vitest'
import { activityStatus } from './serviceActivity.ts'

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
})
