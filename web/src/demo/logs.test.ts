// The demo's log lines (#28): a pure function of time, and the fake
// stream's `log` topic.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decodeLogLines, SERVICES } from '../logs/model.ts'
import { DemoEventSource, setDemoAuth, wantsLogs } from './install.ts'
import { demoLogHistory, demoLogsBetween, HISTORY_MS, LINES_MAX } from './logs.ts'
import { MODEM_DROPOUT, PERIOD_S } from './scenario.ts'

const LOOP = PERIOD_S * 1000
const START = Math.floor(Date.parse('2026-12-19T16:00:00Z') / LOOP) * LOOP

describe('demo log lines', () => {
  it('follow the scenario, in time order, as the server sends them', () => {
    const loop = demoLogsBetween(START - 1, START + LOOP - 1)
    expect(decodeLogLines(loop)).toEqual(loop)
    expect(loop.map((l) => l.t)).toEqual([...loop.map((l) => l.t)].sort((a, b) => a - b))
    const messages = loop.map((l) => l.message)
    expect(messages).toContain('DMR Slot 2, received RF voice header from N0CALL to TG 91')
    expect(messages.some((m) => m.startsWith('DMR Slot 2, network watchdog has expired'))).toBe(true)
    expect(messages.some((m) => m.startsWith('YSF, received network data from KD0SIM'))).toBe(true)
    const error = loop.find((l) => l.level === 'error')!
    expect(error.t).toBe(START + MODEM_DROPOUT.from * 1000)
    expect(error.service).toBe('mmdvm-host')
    // Every level and every service but the display (none fitted) shows up.
    expect(new Set(loop.map((l) => l.level))).toEqual(new Set(['debug', 'info', 'warning', 'error']))
    const known = SERVICES.map(([s]) => s)
    for (const l of loop) expect(known).toContain(l.service)
    // The broker's listener comes every other loop.
    const brokerIn = (start: number) => demoLogsBetween(start - 1, start + LOOP - 1).filter((l) => l.service === 'mosquitto')
    expect(brokerIn(START).length + brokerIn(START + LOOP).length).toBe(2)
  })

  it('are the same for every visitor, and nothing twice across ticks', () => {
    const a = demoLogsBetween(START, START + 60_000)
    const b = [...demoLogsBetween(START, START + 30_000), ...demoLogsBetween(START + 30_000, START + 60_000)]
    expect(b).toEqual(a)
    expect(demoLogsBetween(START, START)).toEqual([])
  })

  it('give the snapshot the last half hour, capped per service', () => {
    const now = START + 100_000
    const history = demoLogHistory(now)
    expect(history[0]!.t).toBeGreaterThan(now - HISTORY_MS)
    expect(history[history.length - 1]!.t).toBeLessThanOrEqual(now)
    const perService = new Map<string, number>()
    for (const l of history) perService.set(l.service, (perService.get(l.service) ?? 0) + 1)
    for (const n of perService.values()) expect(n).toBeLessThanOrEqual(LINES_MAX)
    expect(perService.get('mmdvm-host')).toBe(LINES_MAX)
  })
})

describe('demo stream with the log topic', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(START + 3_500)
  })
  afterEach(() => {
    vi.useRealTimers()
    setDemoAuth('signed-in')
  })

  it('reads the topic list', () => {
    expect(wantsLogs('/api/v1/stream?topics=log')).toBe(true)
    expect(wantsLogs('/api/v1/stream?topics=calls, log')).toBe(true)
    expect(wantsLogs('/api/v1/stream?topics=calls,logs')).toBe(false)
    expect(wantsLogs('/api/v1/stream')).toBe(false)
  })

  it('sends the history in the snapshot, then new lines as log events', () => {
    const es = new DemoEventSource('/api/v1/stream?topics=log')
    const snapshots: { logs?: unknown[] }[] = []
    const lines: { message: string }[] = []
    es.addEventListener('snapshot', (ev) => snapshots.push(JSON.parse((ev as MessageEvent<string>).data)))
    es.addEventListener('log', (ev) => lines.push(JSON.parse((ev as MessageEvent<string>).data)))
    vi.advanceTimersByTime(150)
    expect(snapshots[0]!.logs!.length).toBeGreaterThan(0)
    // The first call starts 4 s into the loop.
    vi.advanceTimersByTime(1000)
    expect(lines.map((l) => l.message)).toContain('DMR Slot 2, received RF voice header from N0CALL to TG 91')
    es.close()
  })

  it('has no logs without the topic', () => {
    const es = new DemoEventSource('/api/v1/stream')
    const snapshots: { logs?: unknown }[] = []
    const lines: unknown[] = []
    es.addEventListener('snapshot', (ev) => snapshots.push(JSON.parse((ev as MessageEvent<string>).data)))
    es.addEventListener('log', () => lines.push(1))
    vi.advanceTimersByTime(3000)
    expect(snapshots[0]).not.toHaveProperty('logs')
    expect(lines).toEqual([])
    es.close()
  })

  it('refuses the topic to a viewer, as the server (decision 53)', () => {
    setDemoAuth('signed-out')
    const es = new DemoEventSource('/api/v1/stream?topics=log')
    const errors: unknown[] = []
    es.addEventListener('error', () => errors.push(1))
    vi.advanceTimersByTime(150)
    expect(errors).toHaveLength(1)
    expect(es.readyState).toBe(DemoEventSource.CLOSED)
  })
})
