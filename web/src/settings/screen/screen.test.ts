// Settings → Screen (#348): the pure parts. The words in place of
// MMDVM-Display's numbers, and that switching type never carries
// `brightness` across (UI criteria 5, 10, 12).
import { describe, expect, it } from 'vitest'
import schemaJson from '../../fixtures/config-schema.json'
import { switchKeep } from '../model.ts'
import { newTable, settingAt, variant, type Schema } from '../schema.ts'
import type { Doc } from '../toml.ts'
import { changeText, fieldAt, settingName, valueWords } from '../words.ts'
import { displayType, layout3, ownPort } from './display.ts'

const schema = schemaJson as unknown as Schema
const spec = (path: string, doc: Doc) => fieldAt(path, doc)!
const oled: Doc = { display: { type: 'oled', oled_type: 3, brightness: 0 } }
const nextion: Doc = { display: { type: 'nextion', brightness: 50 } }

/** What choosing `to` in *Screen type* makes the table, as the field does. */
function switchTo(saved: Doc, draft: Doc, to: string): Doc {
  const keep = switchKeep(saved.display, draft.display, 'type', to, spec('display.type', draft).perVariant)
  return newTable(variant(schema.$defs!.Display!, schema, { type: to }), schema, keep)
}

describe('the Screen page', () => {
  it('reads the type, the port and the layout, with the defaults of a missing table', () => {
    expect(displayType({})).toBe('none')
    expect(ownPort(nextion)).toBe(false)
    expect(ownPort({ display: { type: 'nextion', port: 'modem' } })).toBe(false)
    expect(ownPort({ display: { type: 'nextion', port: '' } })).toBe(true)
    expect(ownPort({ display: { type: 'oled', port: '/dev/ttyUSB0' } })).toBe(false)
    expect(layout3(nextion)).toBe(true)
    expect(layout3({ display: { type: 'nextion', screen_layout: 0 } })).toBe(false)
    expect(layout3(oled)).toBe(false)
  })

  it('names the OLED models, the layouts and brightness in words', () => {
    const model = spec('display.oled_type', oled)
    const setting = settingAt(schema, ['display', 'oled_type'], oled)!
    expect(valueWords(6, setting, model)).toBe('1.3″ SH1106')
    expect(changeText({ path: 'display.oled_type', kind: 'changed', old: '3', new: '6', secret: false }, model)).toBe('0.96″ SSD1306 → 1.3″ SH1106')
    expect(changeText({ path: 'display.type', kind: 'changed', old: 'none', new: 'oled', secret: false }, spec('display.type', oled))).toBe(
      'No screen → Small OLED (128×64, I2C)',
    )
    expect(valueWords(0, settingAt(schema, ['display', 'screen_layout'], nextion)!, spec('display.screen_layout', nextion))).toBe('G4KLX')
    expect(settingName('display.brightness', oled)).toBe('Brightness')
    expect(settingName('display.brightness', nextion)).toBe('Backlight during a call')
    expect(settingName('display.oled_type', nextion)).toBe('OLED model')
  })

  it('never carries brightness across a type switch (OLED contrast is not Nextion backlight %)', () => {
    // OLED with contrast 0 → Nextion: the Nextion's default 50, not 0 (dark).
    expect(switchTo(oled, oled, 'nextion')).toMatchObject({ type: 'nextion', brightness: 50, idle_brightness: 20, port: 'modem', screen_layout: 3 })
    // Nextion at 80 % → OLED: the OLED's default 0, not 80.
    const bright: Doc = { display: { type: 'nextion', brightness: 80 } }
    expect(switchTo(bright, bright, 'oled')).toMatchObject({ type: 'oled', brightness: 0, oled_type: 3 })
    // Back to the saved type: its saved value, even after edits on the other.
    const saved: Doc = { display: { type: 'oled', oled_type: 6, brightness: 200 } }
    expect(switchTo(saved, { display: { type: 'nextion', brightness: 30 } }, 'oled')).toMatchObject({ brightness: 200, oled_type: 6 })
    expect(switchTo(saved, saved, 'none')).toEqual({ type: 'none' })
  })
})
