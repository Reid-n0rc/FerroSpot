// Config mistakes in words a ham can act on: "Line 7, column 3: what is
// wrong. How to fix it." (NFR-11). The server's diagnostics are untrusted
// JSON, so every field is checked before use.
import type { ConfigDiagnostic } from './api.ts'

const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0

/** The fields of `value` that are usable, or `undefined` without a message. */
export function asDiagnostic(value: unknown): ConfigDiagnostic | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const v = value as Record<string, unknown>
  if (typeof v.message !== 'string' || v.message === '') return undefined
  return {
    path: typeof v.path === 'string' ? v.path : '',
    message: v.message,
    ...(isCount(v.line) && { line: v.line }),
    ...(isCount(v.line) && isCount(v.column) && { column: v.column }),
    ...(typeof v.hint === 'string' && v.hint !== '' && { hint: v.hint }),
  }
}

/** `code` spans from the server read as quotes on screen. */
const unquote = (s: string) => s.replace(/`([^`]*)`/g, '“$1”')

const sentence = (s: string) => (/[.!?]$/.test(s) ? s : `${s}.`)

/** One line for a single diagnostic. */
export function describeDiagnostic(d: ConfigDiagnostic): string {
  const where =
    d.line === undefined
      ? ''
      : d.column === undefined
        ? `Line ${d.line}: `
        : `Line ${d.line}, column ${d.column}: `
  // Validation messages ("must be …") need the setting they are about.
  const what = d.path && d.message.startsWith('must ') ? `${d.path} ${d.message}` : d.message
  const parts = [where + sentence(unquote(what))]
  if (d.hint) parts.push(unquote(d.hint))
  return parts.join(' ')
}

/** The first mistake, and how many more there are (`more`: those the server
 * left out); `undefined` when the server sent none we can use. */
export function describeConfigErrors(errors: unknown, more?: unknown): string | undefined {
  if (!Array.isArray(errors)) return undefined
  const usable = errors.map(asDiagnostic).filter((d) => d !== undefined)
  const [first] = usable
  if (!first) return undefined
  const rest = usable.length - 1 + (isCount(more) ? more : 0)
  const tail =
    rest === 0 ? '' : rest === 1 ? ' And 1 more problem.' : ` And ${rest} more problems.`
  return describeDiagnostic(first) + tail
}
