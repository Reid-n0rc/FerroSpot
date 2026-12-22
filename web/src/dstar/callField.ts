// An 8-character D-Star field (RPT1, RPT2, a UR command) with its spaces
// made visible and spelled out (#637 UI criteria lines 1–7, #633 line 8).
import { t } from '../i18n/index.ts'

/** The width of every D-Star callsign field. */
export const FIELD_LEN = 8

/** A repeater field: `call` padded to 7, then `letter` as the 8th
 * (`NZ0P   B`; a 7-character call has no space). */
export const repeaterField = (call: string, letter: string): string =>
  `${call.slice(0, FIELD_LEN - 1).padEnd(FIELD_LEN - 1, ' ')}${letter.slice(0, 1)}`

/** RPT1 for this hotspot (MMDVM-Host compares it byte for byte). */
export const rpt1 = (call: string, module: string): string => repeaterField(call, module)

/** RPT2: the same callsign padded to 7, then `G` (the gateway). */
export const rpt2 = (call: string): string => repeaterField(call, 'G')

/** The value with each space as `·` (U+00B7), for tests and plain text. */
export const dotted = (value: string): string => value.replaceAll(' ', '\u00b7')

/** The value as runs of text and of spaces, in order. */
export function runs(value: string): { text?: string; spaces?: number }[] {
  return (value.match(/ +|[^ ]+/g) ?? []).map((r) => (r.startsWith(' ') ? { spaces: r.length } : { text: r }))
}

/** The field spelled out (`NZ0P + 3 spaces + B`, `7 spaces + E`): what a
 * screen reader reads, and what saves a miscount of the dots. Counts what's
 * there, even when it isn't 8 characters. */
export function spelled(value: string): string {
  const parts = runs(value).map((r) => (r.spaces === undefined ? r.text : t('dstar.spaces', { count: r.spaces })))
  return parts.length === 0 ? t('dstar.spaces', { count: 0 }) : parts.join(' + ')
}
