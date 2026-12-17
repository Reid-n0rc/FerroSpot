import { describe, expect, it } from 'vitest'
import { plainLanguageProblems } from './plain-language.ts'

const problem = { problem: true }
const info = { problem: false }

describe('plainLanguageProblems', () => {
  it.each([
    ['a next step after a full stop', { text: 'Not set up yet', detail: 'Open Settings to start.' }],
    ['a next step after a dash', { text: 'Offline — check the network cable' }],
    ['a next step as the whole message', { text: 'Enter your callsign' }],
    ['a next step in brackets', { text: 'No modem found (check the USB cable)' }],
  ])('accepts %s', (_, msg) => {
    expect(plainLanguageProblems(msg, problem)).toEqual([])
  })

  it('needs no next step for a message that is not a problem', () => {
    expect(plainLanguageProblems({ text: 'Live' }, info)).toEqual([])
  })

  it('wants a next step for a problem', () => {
    expect(plainLanguageProblems({ text: 'Invalid' }, problem)).toEqual([
      expect.stringContaining('does not say what to do next'),
    ])
  })

  it('does not take a verb inside a sentence for a next step', () => {
    expect(plainLanguageProblems({ text: 'The check failed' }, problem)).toHaveLength(1)
  })

  it.each([
    ['an API path', '/api/v1/health: HTTP 500', 'internal path “/api/v1/health”'],
    ['a file path', 'cannot open /etc/ferrospot/x.ini', 'internal path “/etc/ferrospot/x.ini”'],
    ['a source location', 'failed in src/app.rs:12', 'internal path “src/app.rs”'],
    ['a Windows path', 'see C:\\temp', 'internal path “C:\\”'],
    ['an error type', 'TypeError: x is not a function', 'stack trace'],
    ['a stack frame', 'boom\n    at load (main.js:1:2)', 'stack trace'],
    ['a Rust panic', "thread 'main' panicked at x", 'stack trace'],
    ['a status code', 'status 503', 'status code “status 503”'],
    ['HTTP and its code', 'HTTP 404', 'technical term “HTTP”'],
    ['jargon', 'No MQTT connection', 'technical term “MQTT”'],
    ['jargon in any case', 'the Broker is down', 'technical term “Broker”'],
    ['a leaked value', 'callsign is undefined', 'technical term “undefined”'],
    ['a browser error', 'Failed to fetch', 'technical term “fetch”'],
  ])('rejects %s', (_, detail, expected) => {
    const found = plainLanguageProblems({ text: 'Error', detail }, info)
    expect(found.join('\n')).toContain(expected)
  })

  it('accepts numbers that are not status codes', () => {
    expect(plainLanguageProblems({ text: 'Linked to TG 404', detail: 'BER 500 ppm' }, info)).toEqual(
      [],
    )
  })

  it('accepts a config file name', () => {
    expect(
      plainLanguageProblems({ text: 'ferrospot.toml has a mistake', detail: 'Fix line 3.' }, problem),
    ).toEqual([])
  })
})
