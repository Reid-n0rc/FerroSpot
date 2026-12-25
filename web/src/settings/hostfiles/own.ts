// Your own entries (#740): the text of the box as the config's lines, and
// the hotspot's findings on them as the page words them. The hotspot checks
// the draft as it changes and answers with the line and the kind of each
// mistake (`list_line`, own_hosts.rs), so nothing here reads its English.
import type { ConfigDiagnostic } from '../../api.ts'
import { t } from '../../i18n/index.ts'
import { diagnosticText } from '../model.ts'
import type { OwnSpec } from './rows.ts'

/** Most mistakes listed under the box; the rest are counted. */
export const SHOWN_ERRORS = 5

/** The box's text as the config holds it: one line each, without the empty
 * lines at the end. */
export function toLines(text: string): string[] {
  const lines = text.split(/\r\n?|\n/)
  while (lines.length && lines[lines.length - 1]!.trim() === '') lines.pop()
  return lines
}

/** How many entries the lines hold: not the empty ones, nor the notes. */
export const entryCount = (lines: readonly string[]): number =>
  lines.filter((l) => l.trim() !== '' && !l.trim().startsWith('#')).length

export interface OwnError {
  /** The line it is on, from 1; none for the whole list. */
  line?: number
  text: string
}

export interface OwnErrors {
  /** In the hotspot's order, which is line order. */
  items: OwnError[]
  /** With the ones the hotspot only counted. */
  total: number
}

/** One finding in the page's words; a kind this build doesn't know keeps
 * the hotspot's sentence. */
function errorText(d: ConfigDiagnostic, own: OwnSpec): string {
  const { kind, line: n = 0, value = '', other_line: m = 0, count = 0 } = d.list_line!
  switch (kind) {
    case 'shape':
      return t('settings.hostfiles.ownError.shape', { n, fields: t(own.fields) })
    case 'name':
      return t('settings.hostfiles.ownError.name', { n, value, rule: t(own.rule) })
    case 'address':
      return t('settings.hostfiles.ownError.address', { n, value })
    case 'port':
      return t('settings.hostfiles.ownError.port', { n })
    case 'repeat':
      return t('settings.hostfiles.ownError.repeat', { n, name: value, m })
    case 'size':
      return t('settings.hostfiles.ownError.size', { n })
    case 'too_many':
      return t('settings.hostfiles.ownError.tooMany', { max: count })
    default:
      return diagnosticText(d)
  }
}

/** The hotspot's findings on a box. */
export function ownErrors(found: readonly ConfigDiagnostic[], own: OwnSpec): OwnErrors {
  const listed = found.filter((d) => d.list_line?.kind !== 'more')
  const more = found.reduce((n, d) => n + (d.list_line?.kind === 'more' ? (d.list_line.count ?? 0) : 0), 0)
  return {
    items: listed.map((d) => (d.list_line ? { line: d.list_line.line, text: errorText(d, own) } : { text: diagnosticText(d) })),
    total: listed.length + more,
  }
}
