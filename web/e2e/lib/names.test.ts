import { describe, expect, it } from 'vitest'
import { unnamed } from './names.ts'

describe('unnamed', () => {
  it('passes named controls, links, fields, dialogs and landmarks', () => {
    const snap = [
      '- navigation "Main":',
      '  - link "Dashboard":',
      '    - /url: /',
      '- button "Search, Ctrl K" [expanded]',
      '- textbox "Callsign or DMR ID": K0',
      '- checkbox "Hide key-ups under 1.5 s" [checked]',
      '- dialog "Call details":',
      '  - button "Close"',
      '- img "FerroSpot"',
      '- tab "Page 2 of 4" [selected]',
      '- button "Say \\"hi\\""',
    ].join('\n')
    expect(unnamed(snap)).toEqual([])
  })

  it('ignores roles that need no name and text lines', () => {
    const snap = ['- heading "Dashboard" [level=1]', '- paragraph: Idle', '- text: 12 calls', '- list:', '  - listitem:', '- generic'].join('\n')
    expect(unnamed(snap)).toEqual([])
  })

  it('finds controls without a name, with attributes or a value', () => {
    const snap = ['- button', '- button [disabled]', '- textbox: K0', '- img', '- navigation:', '- link:', '  - /url: /x'].join('\n')
    expect(unnamed(snap).map((u) => u.role)).toEqual(['button', 'button', 'textbox', 'img', 'navigation', 'link'])
    expect(unnamed('  - button [pressed]')[0]).toEqual({ role: 'button', name: '', line: '- button [pressed]' })
  })

  it('finds generic names', () => {
    const snap = ['- button "icon"', '- link "Click here"', '- button "×"', '- img "image"', '- button "Close"'].join('\n')
    expect(unnamed(snap).map((u) => u.name)).toEqual(['icon', 'Click here', '×', 'image'])
  })
})
