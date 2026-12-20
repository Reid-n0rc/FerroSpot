import { describe, expect, it } from 'vitest'
import { plainLanguageProblems } from '../plain-language.ts'
import type { Editor } from './store.ts'
import { applyText, canApply, changeText, serviceName, settingName, summary } from './words.ts'

const base: Editor = {
  load: 'ready',
  saved: {},
  missing: false,
  draft: { dmr: { networks: [{ name: 'BM' }, {}] } },
  local: {},
  errors: [],
  more: 0,
  warnings: [],
  checking: false,
  apply: { state: 'idle' },
}
const preview = (n: number, restarts: string[] = []) => ({
  changes: Array.from({ length: n }, (_, i) => ({ path: `p${i}`, kind: 'changed' as const, secret: false })),
  more: 0,
  restarts,
  busy: [],
})

describe('the review words', () => {
  it('name the services, the broker in words', () => {
    expect(['mosquitto', 'mmdvm-host', 'dmrgateway', 'ysfgateway', 'mmdvm-display', 'other'].map(serviceName)).toEqual([
      'the message bus',
      'MMDVM-Host',
      'DMRGateway',
      'YSFGateway',
      'MMDVM-Display',
      'other',
    ])
  })

  it('name settings as their pages do', () => {
    const d = base.draft
    expect(settingName('station.callsign', d)).toBe('Callsign')
    expect(settingName('dmr.networks[0].password', d)).toBe('BM: Password')
    expect(settingName('dmr.networks[1].port', d)).toBe('2: Port')
    expect(settingName('dmr.networks[0]', d)).toBe('BM: the whole entry')
    expect(settingName('dmr.networks[0].tg_rewrite', d)).toBe('BM: tg_rewrite')
    expect(settingName('rf.band_check', d)).toBe('rf.band_check')
  })

  it('say what changed, never a secret', () => {
    expect(changeText({ path: 'x', kind: 'changed', old: 'a', new: 'b', secret: false })).toBe('a → b')
    expect(changeText({ path: 'x', kind: 'changed', secret: true })).toBe('Changed (hidden)')
    expect(changeText({ path: 'x', kind: 'added', new: '3', secret: false })).toBe('Set to 3')
    expect(changeText({ path: 'x', kind: 'added', secret: false })).toBe('Set')
    expect(changeText({ path: 'x', kind: 'removed', old: '3', secret: false })).toBe('Left out (back to its default)')
    expect(changeText({ path: 'x', kind: 'changed', secret: false })).toBe(' → ')
  })

  it('sum the draft up in the bar', () => {
    expect(summary(base)).toBe('Checking the changes…')
    expect(summary({ ...base, local: { a: 'x' }, errors: [{ path: '', message: 'm', kind: 'syntax' }], more: 1 })).toBe('3 mistakes to fix before applying')
    expect(summary({ ...base, previewError: 'The hotspot did not answer.' })).toBe('The hotspot did not answer.')
    expect(summary({ ...base, preview: preview(0) })).toBe('No changes to apply')
    expect(summary({ ...base, preview: preview(1) })).toBe('1 change · nothing restarts')
    expect(summary({ ...base, preview: preview(2, ['dmrgateway', 'ysfgateway']) })).toBe('2 changes · restarts DMRGateway and YSFGateway')
    expect(canApply({ ...base, preview: preview(1) })).toBe(true)
    expect(canApply({ ...base, preview: preview(0) })).toBe(false)
    expect(canApply(base)).toBe(false)
    expect(canApply({ ...base, preview: preview(1), local: { a: 'x' } })).toBe(false)
  })

  it('say what the apply is doing, plainly', () => {
    const texts = [
      applyText({ state: 'applying' }),
      applyText({ state: 'waiting', busy: ['DMR'] }),
      applyText({ state: 'waiting', busy: [] }),
      applyText({ state: 'done', restarted: [], restartFailed: 0 }),
      applyText({ state: 'done', restarted: ['dmrgateway'], restartFailed: 0 }),
      applyText({ state: 'done', restarted: ['dmrgateway'], restartFailed: 2 }),
      applyText({ state: 'busy', busy: ['DMR', 'YSF'] }),
      applyText({ state: 'error', message: 'Nope.' }),
    ]
    expect(texts).toEqual([
      'Applying…',
      'Waiting for the call on DMR to end. Nothing is changed until then.',
      'Waiting for the call to end. Nothing is changed until then.',
      'Applied. Nothing needed a restart.',
      'Applied. Restarted DMRGateway.',
      'Applied, but 2 services did not restart. Open System to check them; they pick up the new settings when they start again.',
      'The call on DMR and YSF is still going after 10 minutes, so nothing was changed. Apply now to interrupt it, or try again later.',
      'Nope.',
    ])
    expect(applyText({ state: 'idle' })).toBeUndefined()
    // Problems say what to do next (NFR-11, #108).
    for (const text of [texts[5]!, texts[6]!]) {
      expect(plainLanguageProblems({ text: 'Apply', detail: text }, { problem: true }), text).toEqual([])
    }
  })
})
