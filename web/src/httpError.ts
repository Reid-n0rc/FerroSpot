// What a failed request says on screen (#108, #339): what happened, why when
// the hotspot said, and one next step, in plain words. Every request helper
// (api.ts, settings/api.ts, auth/*, gps/api.ts, about/api.ts) words its
// failures here, so no page writes its own. The path, the HTTP status and any
// technical text from the server are for the console, never the page: they
// mean nothing to an operator and the plain-language check refuses them.
//
// The server's own words: phase B of the i18n work (#308, docs/i18n.md
// rule 5) gives every API error a `code` that this module will translate.
// Until then a reply's English `error` is shown only when it passes the same
// plain-language check the tests use; anything else falls back to the status.
import { t } from './i18n/index.ts'
import { plainLanguageProblems } from './plain-language.ts'

/** Where the next step points. `ProblemText` turns these words into links. */
export const logsPlace = () => t('request.place.logs')

/** Longest server text worth showing; anything longer is a dump. */
const MAX_REASON = 300

/** The `error` (or `message`) text of a JSON reply, when it has one. */
export function serverReason(reply: unknown): string | undefined {
  if (typeof reply !== 'object' || reply === null) return undefined
  const r = reply as { error?: unknown; message?: unknown }
  const text = typeof r.error === 'string' ? r.error : typeof r.message === 'string' ? r.message : undefined
  const trimmed = text?.trim()
  return trimmed && trimmed.length <= MAX_REASON ? trimmed : undefined
}

/** Written for people: whole sentences, capital first, full stop last.
 * Developer text (`internal server error`, `failed to write …; see server
 * logs`) isn't, so it stays in the console. */
const SENTENCE = /^\p{Lu}.*[.!?]$/su

/** Whether the server's text may go on the page, and whether it already
 * carries a next step. */
function usable(reason: string | undefined): 'whole' | 'reason' | undefined {
  if (!reason || !SENTENCE.test(reason)) return undefined
  if (plainLanguageProblems({ text: reason }, { problem: true }).length === 0) return 'whole'
  return plainLanguageProblems({ text: reason }, { problem: false }).length === 0 ? 'reason' : undefined
}

export interface FailureOptions {
  /** The reply's JSON body, for the server's reason. */
  reply?: unknown
  /** The user may open System → Logs (signed in): a server fault points
   * there. Off on the sign-in page and for viewers. */
  logs?: boolean
}

/** The message for a reply with HTTP `status` (not 2xx, not a 401 that
 * ended the session). */
export function httpErrorMessage(status: number, opts: FailureOptions = {}): string {
  const reason = serverReason(opts.reply)
  const use = usable(reason)
  // The server's sentence already says what happened and what to do.
  if (use === 'whole') return reason!
  // A plain reason without a next step: keep it and add one.
  const plain = use === 'reason' ? reason : undefined
  switch (status) {
    case 400:
    case 422:
      return plain ? t('request.reason', { reason: plain, step: 'fix' }) : t('request.refused')
    case 403:
      return plain ? t('request.reason', { reason: plain, step: 'reload' }) : t('request.forbidden')
    case 404:
      return t('request.missing')
    case 409:
      return plain ? t('request.reason', { reason: plain, step: 'reload' }) : t('request.conflict')
    case 413:
      return t('request.tooLarge')
    case 429:
      return t('request.tooMany')
    case 503:
      return t('request.busy')
  }
  if (status >= 500 && opts.logs) return t('request.failedLogs', { logs: logsPlace() })
  if (status >= 500) return t('request.failed')
  return t('request.refused')
}

/** Log what the page leaves out, then return the message to show. */
export function requestFailed(what: string, status: number, opts: FailureOptions = {}): string {
  const reason = serverReason(opts.reply)
  console.warn(reason ? `${what}: HTTP ${status}: ${reason}` : `${what}: HTTP ${status}`)
  return httpErrorMessage(status, opts)
}

/** No answer at all: the network or the hotspot is down. */
export const noAnswer = () => t('request.noAnswer')
