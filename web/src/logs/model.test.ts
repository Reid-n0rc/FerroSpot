import { describe, expect, it } from 'vitest'
import {
  appendCapped,
  CLIENT_MAX,
  decodeLogLine,
  decodeLogLines,
  DEFAULT_FILTERS,
  downloadName,
  filterLines,
  filtersQuery,
  isFiltered,
  isoTime,
  lineText,
  linesText,
  parseFilters,
  problems,
  SEARCH_MAX,
  serviceName,
  type LogLine,
} from './model.ts'

const T = Date.parse('2026-12-19T16:40:00.123Z')
const line = (over: Partial<LogLine> = {}): LogLine => ({
  t: T,
  service: 'dmr-gateway',
  level: 'warning',
  message: 'BM, Login to the master has failed',
  ...over,
})

describe('decoding', () => {
  it('keeps well-formed lines and drops the rest', () => {
    expect(decodeLogLine({ t: T, service: 'ferrospot', level: 'info', message: 'x', target: 'ferrospot::feed' })).toEqual({
      t: T,
      service: 'ferrospot',
      level: 'info',
      message: 'x',
      target: 'ferrospot::feed',
    })
    expect(decodeLogLine({ t: T, service: 'mosquitto', level: 'error', message: '', target: '' })).toEqual({
      t: T,
      service: 'mosquitto',
      level: 'error',
      message: '',
    })
    for (const bad of [
      null,
      [],
      'x',
      { t: 'now', service: 'a', level: 'info', message: 'x' },
      { t: Infinity, service: 'a', level: 'info', message: 'x' },
      { t: T, service: '', level: 'info', message: 'x' },
      { t: T, service: 'a', level: 'WARN', message: 'x' },
      { t: T, service: 'a', level: 'info', message: 3 },
    ]) {
      expect(decodeLogLine(bad)).toBeUndefined()
    }
    expect(decodeLogLines([line(), { nope: 1 }, line({ level: 'error' })])).toHaveLength(2)
    expect(decodeLogLines(undefined)).toEqual([])
  })

  it('names the services, and keeps an unknown one as it is', () => {
    expect(serviceName('mmdvm-host')).toBe('MMDVM-Host')
    expect(serviceName('ysf-gateway')).toBe('YSFGateway')
    expect(serviceName('m17-gateway')).toBe('m17-gateway')
  })
})

describe('buffer', () => {
  it('keeps the newest lines up to the cap', () => {
    const many = Array.from({ length: CLIENT_MAX + 5 }, (_, i) => line({ t: i }))
    const kept = appendCapped([], many)
    expect(kept).toHaveLength(CLIENT_MAX)
    expect(kept[0]!.t).toBe(5)
    expect(appendCapped([line({ t: 1 })], [line({ t: 2 })], 1)).toEqual([line({ t: 2 })])
    const before = [line()]
    expect(appendCapped(before, [])).not.toBe(before)
  })
})

describe('filters', () => {
  const lines = [
    line({ level: 'debug', service: 'mmdvm-host', message: 'MMDVM status' }),
    line({ level: 'info', service: 'mmdvm-host', message: 'DMR Slot 2, received RF voice header' }),
    line({ level: 'warning' }),
    line({ level: 'error', service: 'ysf-gateway', message: 'Cannot open socket' }),
  ]

  it('filter by level, service and text (any case, also the service name)', () => {
    expect(filterLines(lines, DEFAULT_FILTERS)).toHaveLength(3)
    expect(filterLines(lines, { ...DEFAULT_FILTERS, level: 'debug' })).toHaveLength(4)
    expect(filterLines(lines, { ...DEFAULT_FILTERS, level: 'warning' }).map((l) => l.level)).toEqual(['warning', 'error'])
    expect(filterLines(lines, { ...DEFAULT_FILTERS, level: 'error' })).toHaveLength(1)
    expect(filterLines(lines, { ...DEFAULT_FILTERS, service: 'mmdvm-host' })).toHaveLength(1)
    expect(filterLines(lines, { ...DEFAULT_FILTERS, q: '  LOGIN ' })).toHaveLength(1)
    expect(filterLines(lines, { ...DEFAULT_FILTERS, q: 'ysfgateway' })).toHaveLength(1)
  })

  it('round-trip through the URL, unknown values falling back', () => {
    expect(parseFilters('')).toEqual(DEFAULT_FILTERS)
    const f = { service: 'dmr-gateway', level: 'warning' as const, q: 'login' }
    expect(filtersQuery(f)).toBe('?service=dmr-gateway&level=warning&q=login')
    expect(parseFilters(filtersQuery(f))).toEqual(f)
    expect(filtersQuery(DEFAULT_FILTERS)).toBe('')
    expect(parseFilters('?service=evil&level=loud')).toEqual(DEFAULT_FILTERS)
    expect(parseFilters(`?q=${'x'.repeat(SEARCH_MAX + 10)}`).q).toHaveLength(SEARCH_MAX)
    expect(isFiltered(DEFAULT_FILTERS)).toBe(false)
    expect(isFiltered({ ...DEFAULT_FILTERS, q: ' ' })).toBe(false)
    expect(isFiltered({ ...DEFAULT_FILTERS, level: 'error' })).toBe(true)
    expect(isFiltered({ ...DEFAULT_FILTERS, service: 'mosquitto' })).toBe(true)
  })
})

describe('copy and download text', () => {
  it('writes ISO times in UTC or with the local offset', () => {
    expect(isoTime(T, true)).toBe('2026-12-19T16:40:00.123Z')
    const local = isoTime(T, false)
    expect(local).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.123[+-]\d\d:\d\d$/)
    expect(Date.parse(local)).toBe(T)
  })

  it('has one line per log line, with service and level in words', () => {
    expect(lineText(line(), true)).toBe('2026-12-19T16:40:00.123Z DMRGateway warning BM, Login to the master has failed')
    expect(linesText([line(), line({ level: 'error' })], true).split('\n')).toHaveLength(3)
    expect(linesText([], true)).toBe('')
  })

  it('names the file after the hotspot and the time', () => {
    const at = new Date(2026, 11, 19, 16, 5).getTime()
    expect(downloadName('ferro-pi5', at)).toBe('ferrospot-logs-ferro-pi5-20261219-1605.txt')
    expect(downloadName('../evil host', at)).toBe('ferrospot-logs-evilhost-20261219-1605.txt')
    expect(downloadName(undefined, at)).toBe('ferrospot-logs-20261219-1605.txt')
  })

  it('counts warnings and errors', () => {
    expect(problems([line({ level: 'info' }), line(), line({ level: 'error' })])).toBe(2)
  })
})
