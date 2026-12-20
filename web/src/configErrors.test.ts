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
    expect(two).toMatch(/\. And 1 more problem\.$/)
    const three = describeConfigErrors([syntax, syntax, syntax])
    expect(three).toMatch(/And 2 more problems\.$/)
    // Those the server left out count too; a bad count is ignored.
    expect(describeConfigErrors([syntax], 1)).toMatch(/And 1 more problem\.$/)
    expect(describeConfigErrors([syntax, syntax], 480)).toMatch(/And 481 more problems\.$/)
    expect(describeConfigErrors([syntax], -3)).toBe(describeDiagnostic(syntax))
    expect(describeConfigErrors([syntax], 'x')).toBe(describeDiagnostic(syntax))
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

  it('shows warnings of a valid config on the Configuration row (#191)', () => {
    const warning = { path: 'station.cw_id.enabled', message: 'Station identification is off' }
    expect(
      configStatus({ state: 'ok', data: { present: true, valid: true, warnings: [warning] } }),
    ).toEqual({ tone: 'warn', text: 'Needs attention', detail: 'Station identification is off.' })
    expect(
      configStatus({ state: 'ok', data: { present: true, valid: true, warnings: [] } }),
    ).toEqual({ tone: 'ok', text: 'Valid' })
  })

  it('shows on the Configuration row, falling back to where to look', () => {
    expect(
      configStatus({
        state: 'ok',
        data: { present: true, valid: false, error: 'old text', errors: [syntax] },
      }),
    ).toEqual({ tone: 'error', text: 'Invalid', detail: describeDiagnostic(syntax) })
    expect(
      configStatus({
        state: 'ok',
        data: { present: true, valid: false, errors: [syntax], more: 5 },
      }).detail,
    ).toMatch(/And 5 more problems\.$/)
    expect(
      configStatus({
        state: 'ok',
        data: { present: true, valid: false, error: 'old text', errors: [] },
      }).detail,
    ).toBe("The config file has a mistake the hotspot couldn't point to. Open Settings to check it; System → Logs has what the hotspot found.")
  })
})
