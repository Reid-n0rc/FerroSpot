// What a failed request says on screen (#108, #339): what happened and what
// to do, in plain words. The path and the HTTP status are for the console,
// never the page: they mean nothing to an operator and the plain-language
// check refuses them.
import { t } from './i18n/index.ts'

/** The message for a reply with HTTP `status` (not 2xx, not 401). */
export function httpErrorMessage(status: number): string {
  if (status === 403) return t('request.forbidden')
  if (status === 404) return t('request.missing')
  return t('request.failed')
}

/** Log what the page leaves out, then return the message to show. */
export function requestFailed(what: string, status: number): string {
  console.warn(`${what}: HTTP ${status}`)
  return httpErrorMessage(status)
}
