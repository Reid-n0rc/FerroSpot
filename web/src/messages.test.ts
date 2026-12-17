// Every message the dashboard can show for a problem, produced by the real
// code paths (status.ts, api.ts), checked for plain language and a next step
// (NFR-11, #95). Add a row for every new message.
//
// Rows marked `gap` fail the check today. They run as `it.fails`, so they
// pass while the gap is open and fail once the wording is fixed: then delete
// the `gap` field. Never add a `gap` to make a new message pass.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getConfigStatus, getHealth } from './api.ts'
import type { Feed, Snapshot } from './feed.ts'
import { callNote } from './format.ts'
import { plainLanguageProblems, type Message } from './plain-language.ts'
import {
  configStatus,
  feedStatus,
  healthStatus,
  modemStatus,
  modeStatus,
  summaryStatus,
  ysfLinkStatus,
  type Load,
} from './status.ts'

/** Issue that rewrites the dashboard's problem messages. */
const WORDING = '#108'
/** Issue that reports config mistakes by line and column with a fix. */
const LINE_COLUMN = '#110'

/** The message a failed API call leaves on screen (what `useApi` stores). */
async function apiError(
  call: () => Promise<unknown>,
  respond: () => Promise<Response>,
): Promise<Load<never>> {
  vi.stubGlobal('fetch', vi.fn(respond))
  try {
    await call()
  } catch (err) {
    return { state: 'error', message: err instanceof Error ? err.message : String(err) }
  }
  throw new Error('expected the call to fail')
}

const serverError = () => Promise.resolve(new Response('oops', { status: 500 }))
const offline = () => Promise.reject(new TypeError('Failed to fetch'))

const SNAPSHOT: Snapshot = { connected: true, services: {}, last_heard: [] }
const feed = (s: Partial<Snapshot>): Feed => ({ stream: 'open', snapshot: { ...SNAPSHOT, ...s } })

interface Row {
  name: string
  message: () => Message | Promise<Message>
  /** Reports a problem, so it must say what to do next. */
  problem: boolean
  /** Issue tracking a known failure of this row. */
  gap?: string
}

const ROWS: Row[] = [
  // Backend (System card).
  {
    name: 'backend answers with an error',
    message: async () => healthStatus(await apiError(() => getHealth(), serverError)),
    problem: true,
    gap: WORDING,
  },
  {
    name: 'backend unreachable',
    message: async () => healthStatus(await apiError(() => getHealth(), offline)),
    problem: true,
    gap: WORDING,
  },
  {
    name: 'backend degraded',
    message: () => healthStatus({ state: 'ok', data: { status: 'starting', version: '0.1.0' } }),
    problem: true,
    gap: WORDING,
  },
  // Configuration (System card).
  {
    name: 'config status unavailable',
    message: async () => configStatus(await apiError(() => getConfigStatus(), serverError)),
    problem: true,
    gap: WORDING,
  },
  {
    name: 'first start, no config yet',
    message: () => configStatus({ state: 'ok', data: { present: false, valid: false } }),
    problem: true,
    gap: WORDING,
  },
  {
    name: 'config breaks a rule',
    message: () =>
      configStatus({
        state: 'ok',
        data: {
          present: true,
          valid: false,
          error:
            'config failed validation: station.callsign: must be 3-8 uppercase letters and digits, containing at least one digit and one letter',
        },
      }),
    problem: true,
    gap: WORDING,
  },
  {
    name: 'config is not valid TOML',
    message: () =>
      configStatus({
        state: 'ok',
        data: {
          present: true,
          valid: false,
          error: 'config is not valid TOML: expected `=` (at bytes 12..13)',
        },
      }),
    problem: true,
    gap: LINE_COLUMN,
  },
  {
    name: 'config invalid without a reason',
    message: () => configStatus({ state: 'ok', data: { present: true, valid: false } }),
    problem: true,
    gap: WORDING,
  },
  // Live feed (System card).
  {
    name: 'live feed lost',
    message: () => feedStatus({ stream: 'error' }),
    problem: true,
    gap: WORDING,
  },
  {
    name: 'live feed connecting',
    message: () => feedStatus({ stream: 'connecting' }),
    problem: false,
  },
  {
    name: 'radio services not reporting',
    message: () => feedStatus(feed({ connected: false })),
    problem: true,
    gap: WORDING,
  },
  // Radio card.
  {
    name: 'modem not reported yet',
    message: () => modemStatus(feed({})),
    problem: false,
  },
  {
    name: 'modem closed',
    message: () => modemStatus(feed({ modem_open: false })),
    problem: true,
    gap: WORDING,
  },
  {
    name: 'modem closed with a reason',
    message: () => modemStatus(feed({ modem_open: false, modem_problem: 'No answer from modem' })),
    problem: true,
    gap: WORDING,
  },
  {
    name: 'modem open with a problem',
    message: () => modemStatus(feed({ modem_open: true, modem_problem: 'Firmware is old' })),
    problem: true,
    gap: WORDING,
  },
  { name: 'mode error', message: () => modeStatus(feed({ mode: 'error' })), problem: true, gap: WORDING },
  {
    name: 'mode lockout',
    message: () => modeStatus(feed({ mode: 'lockout' })),
    problem: true,
    gap: WORDING,
  },
  { name: 'reflector not linked', message: () => ysfLinkStatus(feed({})), problem: false },
  // Summary line: points at the rows above, which carry the next step.
  {
    name: 'summary with problems',
    message: () => summaryStatus([{ tone: 'error', text: 'x' }, { tone: 'warn', text: 'y' }]),
    problem: false,
  },
  // How a call ended: information about someone else's transmission.
  ...['lost', 'timeout', 'rejected', 'superseded'].map(
    (state): Row => ({
      name: `call ended: ${state}`,
      message: () => ({ text: callNote({ state } as never) ?? '' }),
      problem: false,
    }),
  ),
]

describe('user-facing messages are plain and say what to do next', () => {
  afterEach(() => vi.unstubAllGlobals())

  for (const row of ROWS) {
    const check = async () => {
      const msg = await row.message()
      expect(plainLanguageProblems(msg, { problem: row.problem }), JSON.stringify(msg)).toEqual([])
    }
    if (row.gap) {
      it.fails(`${row.name} (known gap ${row.gap})`, check)
    } else {
      it(row.name, check)
    }
  }
})
