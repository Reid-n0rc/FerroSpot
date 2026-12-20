// The demo's System page data (#126): signed in only, as on the hotspot.
import { afterEach, describe, expect, it } from 'vitest'
import { decodeSystem } from '../system/api.ts'
import { demoResponse, setDemoAuth } from './install.ts'

describe('demo System page (#126)', () => {
  afterEach(() => setDemoAuth('signed-in'))

  it('answers a signed-in user with a full report, a viewer with 401', async () => {
    setDemoAuth('signed-in')
    const res = demoResponse('GET', '/api/v1/system', Date.now())
    expect(res.status).toBe(200)
    const report = decodeSystem(await res.json())
    expect(report.services.map((s) => s.name)).toContain('dmrgateway')
    expect(report.hostfiles).toHaveLength(4)
    setDemoAuth('signed-out')
    expect(demoResponse('GET', '/api/v1/system').status).toBe(401)
  })
})
