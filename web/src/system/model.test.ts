// The System page's wording and arithmetic (#126).
import { describe, expect, it } from 'vitest'
import { decodeSystem, type HostFileRow, type Resources } from './api.ts'
import { bytes, cpuPercent, duration, exitText, hostFileSource, hostFileStatus, tcxo } from './model.ts'
import { demoSystem } from '../demo/system.ts'

const budgets = { rss_bytes: 1, container_bytes: 1, idle_cpu_percent: 5 }
const res = (cpu: number | undefined, up: number): Resources => ({ cpu_seconds: cpu, uptime_secs: up, budgets })
const NOW = 1_797_600_000_000

describe('system model', () => {
  it('words an exit', () => {
    expect(exitText({ signal: 9 })).toBe('stopped by SIGKILL')
    expect(exitText({ signal: 31 })).toBe('stopped by 31')
    expect(exitText({ code: 1 })).toBe('exited with code 1')
    expect(exitText({})).toBe('exited with code 0')
  })

  it('formats sizes and durations', () => {
    expect(bytes(512)).toBe('512 B')
    expect(bytes(1536)).toBe('1.5 KiB')
    expect(bytes(200 * 1024 * 1024)).toBe('200 MiB')
    expect(bytes(4.1 * 1024 ** 3)).toBe('4.1 GiB')
    expect(bytes(3 * 1024 ** 5)).toBe('3072 TiB')
    expect(duration(42.9)).toBe('42 s')
    expect(duration(480)).toBe('8 min')
    expect(duration(5 * 3600 + 12 * 60)).toBe('5 h 12 min')
    expect(duration(3 * 86_400 + 4 * 3600)).toBe('3 d 4 h')
  })

  it('finds the TCXO in a firmware description', () => {
    expect(tcxo('MMDVM_HS_Hat-v1.6.1 20231115 14.7456MHz ADF7021')).toBe('14.7456 MHz')
    expect(tcxo('MMDVM 20200101 12.288 MHz')).toBe('12.288 MHz')
    expect(tcxo('MMDVM 20200101')).toBeUndefined()
    expect(tcxo(undefined)).toBeUndefined()
  })

  it('works out CPU use between two reports, or since the start', () => {
    expect(cpuPercent(res(10, 1000))).toBe(1)
    expect(cpuPercent(res(11, 1100), res(10, 1000))).toBe(1)
    // A server restart in between: the counters went back, so no negative use.
    expect(cpuPercent(res(1, 2000), res(10, 1000))).toBe(0)
    expect(cpuPercent(res(10, 1000), res(10, 1000))).toBe(1)
    expect(cpuPercent(res(undefined, 1000))).toBeUndefined()
    expect(cpuPercent(res(0, 0))).toBeUndefined()
  })

  it('tells a host file’s state and source', () => {
    const row = (r: Partial<HostFileRow>): HostFileRow => ({ file: 'dmr_ids', source: 'download', ...r })
    const s = NOW / 1000
    expect(hostFileStatus(row({}), NOW).text).toBe('Not downloaded yet')
    expect(hostFileStatus(row({ source: 'image', file: 'ysf_hosts' }), NOW)).toEqual({ tone: 'warn', text: 'Missing' })
    expect(hostFileStatus(row({ entries: 5, last_ok: false }), NOW).text).toBe('Last download failed')
    expect(hostFileStatus(row({ entries: 5, checked: s - 4 * 86_400 }), NOW).text).toBe('Out of date')
    expect(hostFileStatus(row({ entries: 5, fetched: s - 86_400 }), NOW).text).toBe('Current')
    expect(hostFileStatus(row({ entries: 5 }), NOW).text).toBe('Current')
    expect(hostFileStatus(row({ file: 'talkgroups', entries: 5, checked: s - 10 * 86_400 }), NOW).text).toBe('Current')
    expect(hostFileStatus(row({ file: 'fcs_rooms', source: 'image', entries: 5, fetched: s - 400 * 86_400 }), NOW).text).toBe(
      'Included',
    )
    expect(hostFileSource(row({ url: 'https://radioid.net/static/user.csv' }))).toBe('From radioid.net')
    expect(hostFileSource(row({}))).toBe('Not downloaded')
    expect(hostFileSource(row({ url: 'https://' }))).toBe('Not downloaded')
    expect(hostFileSource(row({ source: 'image' }))).toBe('Comes with FerroSpot')
  })

  it('decodes the demo’s report and refuses a bad one', () => {
    expect(decodeSystem(demoSystem(NOW)).services).toHaveLength(5)
    const bad = demoSystem(NOW)
    bad.resources.rss_bytes = -1
    expect(() => decodeSystem(bad)).toThrow()
    const link = demoSystem(NOW)
    link.hostfiles[0]!.url = 'javascript:alert(1)'
    expect(() => decodeSystem(link)).toThrow()
  })
})
