// The words of the review bar and sheet (#40): pure, unit-tested.
import { t } from '../i18n/index.ts'
import { getLocale } from '../i18n/locale.ts'
import type { Change } from './api.ts'
import { getIn } from './model.ts'
import { PAGES } from './pages.ts'
import { parsePath } from './schema.ts'
import type { ApplyState, Editor } from './store.ts'
import { isTable, type Doc } from './toml.ts'

/** `DMRGateway and YSFGateway`: names joined as a sentence does, in the
 * active language. */
export const list = (items: string[]) => new Intl.ListFormat(getLocale(), { type: 'conjunction' }).format(items)

/** The services the UI names: the G4KLX programs keep their own names
 * (never translated); the broker is said in words. */
export function serviceName(service: string): string {
  switch (service) {
    case 'mosquitto':
      return t('settings.service.broker')
    case 'mmdvm-host':
      return 'MMDVM-Host'
    case 'dmrgateway':
      return 'DMRGateway'
    case 'ysfgateway':
      return 'YSFGateway'
    case 'mmdvm-display':
      return 'MMDVM-Display'
    default:
      return service
  }
}

/** The name of the setting at `path` as its page labels it, or the path. */
export function settingName(path: string, draft: Doc): string {
  const p = parsePath(path)
  for (const page of PAGES) {
    for (const s of page.sections) {
      if ('list' in s) {
        const base = s.list.path.split('.')
        if (base.every((seg, i) => p[i] === seg) && typeof p[base.length] === 'number') {
          const rest = p.slice(base.length + 1).join('.')
          const field = s.list.fields.find((f) => f.path === rest)
          const entry = getIn(draft, p.slice(0, base.length + 1))
          const name = isTable(entry) && typeof entry[s.list.name] === 'string' ? (entry[s.list.name] as string) : String((p[base.length] as number) + 1)
          return t('settings.review.inList', { entry: name, setting: field ? t(field.label) : rest || t('settings.review.wholeEntry') })
        }
      } else {
        const field = s.fields.find((f) => f.path === path)
        if (field) return t(field.label)
      }
    }
  }
  return path
}

export function changeText(c: Change): string {
  if (c.secret) return t('settings.review.secretChanged')
  if (c.kind === 'added') return c.new === undefined ? t('settings.review.set') : t('settings.review.added', { value: c.new })
  if (c.kind === 'removed') return t('settings.review.removed')
  return t('settings.review.changed', { from: c.old ?? '', to: c.new ?? '' })
}

/** The bar's one line: how many changes and what restarts. */
export function summary(e: Editor): string {
  const problems = e.errors.length + e.more + Object.keys(e.local).length
  if (problems > 0) return t('settings.review.problems', { count: problems })
  if (e.previewError) return e.previewError
  const p = e.preview
  if (!p) return t('settings.review.checking')
  const count = p.changes.length + p.more
  if (count === 0) return t('settings.review.none')
  return p.restarts.length
    ? t('settings.review.summaryRestarts', { count, services: list(p.restarts.map(serviceName)) })
    : t('settings.review.summary', { count })
}

export const canApply = (e: Editor) =>
  e.errors.length === 0 && Object.keys(e.local).length === 0 && !!e.preview && e.preview.changes.length + e.preview.more > 0

/** What the apply is doing, in words: for the status line. */
export function applyText(a: ApplyState): string | undefined {
  switch (a.state) {
    case 'applying':
      return t('settings.apply.applying')
    case 'waiting':
      return a.busy.length ? t('settings.apply.waitingFor', { modes: list(a.busy) }) : t('settings.apply.waiting')
    case 'done':
      if (a.restartFailed > 0) return t('settings.apply.doneRestartFailed', { count: a.restartFailed })
      return a.restarted.length ? t('settings.apply.doneRestarted', { services: list(a.restarted.map(serviceName)) }) : t('settings.apply.done')
    case 'busy':
      return t('settings.apply.stillBusy', { modes: list(a.busy) })
    case 'error':
      return a.message
    default:
      return undefined
  }
}
