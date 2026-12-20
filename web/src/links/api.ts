// Link control (#241, decision 77): `GET /api/v1/links` lists each mode's
// link provider, `POST /api/v1/links/{mode}` links or unlinks now. Signed in
// only (auth/policy.rs). The result of a change arrives on the live stream
// (`link` event); the reply only says the command went out.
import { getJson, SIGNED_OUT_MESSAGE } from '../api.ts'
import { withBase } from '../base.ts'
import { CSRF_HEADER, csrfToken, sessionEnded } from '../auth/session.ts'
import { reportContact } from '../contact.ts'
import { noAnswer, requestFailed } from '../httpError.ts'
import { t } from '../i18n/index.ts'

export const LINKS_PATH = '/api/v1/links'

/** How a provider changes the link (`links::How`). */
export type How = 'live' | 'restart' | 'unavailable'

export type Action = 'link' | 'unlink'

/** One DMR slot: `live` switches from here, `radio` from the radio only. */
export interface SlotCapability {
  slot: number
  how: 'live' | 'radio'
  /** Talkgroup ranges the slot can switch to, `[first, last]`. */
  ranges: [number, number][]
}

/** How to run a parrot (echo) test. */
export interface Parrot {
  /** `link`: link to a parrot reflector (YSF); `radio`: call it from the radio (DMR). */
  how: 'link' | 'radio'
  /** What to search the reflector list for (`link`). */
  search?: string
  /** The private call to make (`radio`, BrandMeister's 9990). */
  privateCall?: number
  slots: number[]
  network?: string
}

export interface Provider {
  /** `ysf`, `dmr`, later `m17`, `dstar`. */
  mode: string
  /** The mode's name in calls (`YSF`). */
  callMode: string
  how: How
  /** Why it is unavailable, in plain words. */
  reason?: string
  actions: Action[]
  /** DMR: the slots. */
  slots: SlotCapability[]
  parrot?: Parrot
  /** DMR: the talkgroup selected per slot, as FerroSpot set it. */
  selected: Record<number, number>
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

function decodeSlots(v: unknown): SlotCapability[] {
  if (!Array.isArray(v)) return []
  return v.filter(isObj).flatMap((s) => {
    if (!isNum(s.slot)) return []
    const ranges = Array.isArray(s.ranges)
      ? s.ranges.filter((r): r is [number, number] => Array.isArray(r) && r.length === 2 && r.every(isNum))
      : []
    return [{ slot: s.slot, how: s.how === 'live' ? ('live' as const) : ('radio' as const), ranges }]
  })
}

function decodeParrot(v: unknown): Parrot | undefined {
  if (!isObj(v) || (v.how !== 'link' && v.how !== 'radio')) return undefined
  const out: Parrot = { how: v.how, slots: Array.isArray(v.slots) ? v.slots.filter(isNum) : [] }
  if (typeof v.search === 'string') out.search = v.search
  if (isNum(v.private_call)) out.privateCall = v.private_call
  if (typeof v.network === 'string') out.network = v.network
  return out
}

function decodeSelected(v: unknown): Record<number, number> {
  const out: Record<number, number> = {}
  if (!isObj(v)) return out
  for (const [k, tg] of Object.entries(v)) if (isNum(tg) && /^\d+$/.test(k)) out[Number(k)] = tg
  return out
}

/** The server's `providers` in the UI's terms; anything unexpected is left out. */
export function decodeLinks(v: unknown): Provider[] {
  if (!isObj(v) || !Array.isArray(v.providers)) throw new TypeError('links: expected providers')
  return v.providers.filter(isObj).flatMap((p) => {
    const caps = isObj(p.capabilities) ? p.capabilities : {}
    if (typeof p.mode !== 'string') return []
    const how: How = caps.how === 'live' || caps.how === 'restart' ? caps.how : 'unavailable'
    const actions = Array.isArray(caps.actions)
      ? caps.actions.filter((a): a is Action => a === 'link' || a === 'unlink')
      : []
    const state = isObj(p.state) ? p.state : {}
    const out: Provider = {
      mode: p.mode,
      callMode: typeof p.call_mode === 'string' ? p.call_mode : p.mode.toUpperCase(),
      how,
      actions,
      slots: decodeSlots(isObj(caps.targets) ? caps.targets.slots : undefined),
      selected: decodeSelected(state.selected),
    }
    if (typeof caps.reason === 'string') out.reason = caps.reason
    const parrot = decodeParrot(caps.parrot)
    if (parrot) out.parrot = parrot
    return [out]
  })
}

export const getLinks = (signal?: AbortSignal) => getJson(LINKS_PATH, decodeLinks, signal)

export interface LinkRequest {
  action: Action
  target?: string
  slot?: number
  /** Go ahead although a call is on air. */
  confirm?: boolean
}

export type LinkResult =
  | { ok: true; sent: string[] }
  /** `confirm`: a call is on air; asking again with `confirm: true` goes ahead. */
  | { ok: false; message: string; confirm?: boolean }

/** Ask the hotspot to link or unlink `mode` now. */
export async function postLink(mode: string, request: LinkRequest): Promise<LinkResult> {
  const path = `${LINKS_PATH}/${encodeURIComponent(mode)}`
  const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' }
  const csrf = csrfToken()
  if (csrf) headers[CSRF_HEADER] = csrf
  let res: Response
  try {
    res = await fetch(withBase(path), { method: 'POST', headers, body: JSON.stringify(request) })
  } catch {
    reportContact(false)
    return { ok: false, message: noAnswer() }
  }
  reportContact(true)
  if (res.status === 401) {
    sessionEnded()
    return { ok: false, message: SIGNED_OUT_MESSAGE }
  }
  let data: unknown
  try {
    data = await res.json()
  } catch {
    data = undefined
  }
  if (res.status === 409 && isObj(data) && data.confirm_required === true) {
    return { ok: false, confirm: true, message: t('links.busy') }
  }
  if (!res.ok) return { ok: false, message: requestFailed(path, res.status, { reply: data, logs: true }) }
  const sent = isObj(data) && Array.isArray(data.sent) ? data.sent.filter((s): s is string => typeof s === 'string') : []
  return { ok: true, sent }
}
