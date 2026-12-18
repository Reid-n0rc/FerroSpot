import { describe, expect, it } from 'vitest'
import { asDiagnostic, describeConfigErrors, describeDiagnostic } from './configErrors.ts'
import { configStatus } from './status.ts'

const syntax = {
  path: '',
  message: 'key with no value, expected `=`',
  kind: 'missing_equals',
  line: 7,
  column: 3,
  hint: 'Add `=` between the key and its value, for example `dmr_id = 1234567`.',
}

describe('config errors', () => {
  it('says the line, column, what is wrong and how to fix it', () => {
    expect(describeDiagnostic(syntax)).toBe(
      'Line 7, column 3: key with no value, expected “=”. ' +
        'Add “=” between the key and its value, for example “dmr_id = 1234567”.',
    )
  })

  it('names the setting of a validation message', () => {
    expect(
      describeDiagnostic({
        path: 'station.callsign',
        message: 'must be 3-8 uppercase letters and digits',
        line: 5,
        column: 12,
        hint: 'Change `callsign`: it must be 3-8 uppercase letters and digits.',
      }),
    ).toBe(
      'Line 5, column 12: station.callsign must be 3-8 uppercase letters and digits. ' +
        'Change “callsign”: it must be 3-8 uppercase letters and digits.',
    )
  })

  it('leaves out what it does not know', () => {
    expect(describeDiagnostic({ path: '', message: 'enable at least one mode' })).toBe(
      'enable at least one mode.',
    )
    expect(describeDiagnostic({ path: '', message: 'oops!', line: 2 })).toBe('Line 2: oops!')
  })

  it('counts the other mistakes', () => {
    const two = describeConfigErrors([syntax, { path: 'a', message: 'b' }])
    expect(two).toMatch(/Also 1 more mistake\.$/)
    const three = describeConfigErrors([syntax, syntax, syntax])
    expect(three).toMatch(/Also 2 more mistakes\.$/)
  })

  it('ignores malformed diagnostics', () => {
    expect(describeConfigErrors(undefined)).toBeUndefined()
    expect(describeConfigErrors('x')).toBeUndefined()
    expect(describeConfigErrors([null, 3, { message: '' }, { path: 'x' }])).toBeUndefined()
    expect(asDiagnostic({ message: 'm', path: 5, line: 0, column: 2, hint: 7 })).toEqual({
      path: '',
      message: 'm',
    })
    expect(asDiagnostic({ message: 'm', line: 1.5 })).toEqual({ path: '', message: 'm' })
    expect(asDiagnostic({ message: 'm', line: 4, column: -1, hint: '' })).toEqual({
      path: '',
      message: 'm',
      line: 4,
    })
  })

  it('shows on the Configuration row, falling back to the old error text', () => {
    expect(
      configStatus({
        state: 'ok',
        data: { present: true, valid: false, error: 'old text', errors: [syntax] },
      }),
    ).toEqual({ tone: 'error', text: 'Invalid', detail: describeDiagnostic(syntax) })
    expect(
      configStatus({
        state: 'ok',
        data: { present: true, valid: false, error: 'old text', errors: [] },
      }).detail,
    ).toBe('old text')
  })
})
