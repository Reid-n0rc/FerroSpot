// Which modes the connected radio can run, for Settings → Modes (#724, from
// #419's capability model: `capabilities` in the snapshot, capabilities.rs).
// A mode the radio can't run, and that is off, has no section on the page;
// it is named once, with the reason, in *Not on this radio* at the foot. A
// mode whose answer isn't known (no snapshot yet, `unknown`, or a reason
// this build has no words for) is treated as one that can run: its switch
// stays, and the hotspot's own check refuses it if it must.
import { feedSlice, useFeedSlice } from '../connection.ts'
import type { Capability } from '../feed.ts'
import { isTable, type Doc } from './toml.ts'

/** The modes the page answers for, in page order: the config table and the
 * name the snapshot uses (MMDVM-Host's, a protocol name, never translated).
 * P25, NXDN and POCSAG are left out on purpose: nothing packages them. */
export const RADIO_MODES = [
  { mode: 'dmr', name: 'DMR' },
  { mode: 'ysf', name: 'YSF' },
  { mode: 'dstar', name: 'D-Star' },
  { mode: 'm17', name: 'M17' },
] as const

export type RadioMode = (typeof RADIO_MODES)[number]['mode']
export type Capabilities = Readonly<Record<string, Capability>> | undefined

const CAPABILITIES = feedSlice('capabilities')

/** What the radio can run, from the live feed; nothing until it says. */
export const useCapabilities = (): Capabilities => useFeedSlice(CAPABILITIES).snapshot?.capabilities

/** Why a mode can't run, as the page words it (`settings.modes.unavailable.*`). */
export type Reason = 'sx1255' | 'm17' | 'firmware' | 'firmwareNamed'

export const radioModeName = (mode: RadioMode): string => RADIO_MODES.find((m) => m.mode === mode)!.name

function reasonOf(c: Capability | undefined): Reason | undefined {
  if (c?.status === 'unsupported_by_modem') {
    if (c.radio === 'sx1255') return 'sx1255'
    if (c.radio === 'mmdvm') return c.firmware ? 'firmwareNamed' : 'firmware'
  }
  if (c?.status === 'unsupported_by_software' && c.needs === 'm17_on_mmdvm') return 'm17'
  return undefined
}

/** Whether the radio is known not to run `mode`. */
export const cantRun = (caps: Capabilities, mode: RadioMode): boolean => reasonOf(caps?.[radioModeName(mode)]) !== undefined

const isOn = (doc: Doc, mode: RadioMode): boolean => {
  const table = doc[mode]
  return isTable(table) && table.enabled === true
}

/** Whether the page leaves `mode`'s section out: the radio can't run it, and
 * it is off both in the applied config and in the draft. One that was on
 * keeps its section until the change is applied, so it can be turned off and
 * doesn't vanish under the pointer. */
export const leftOut = (caps: Capabilities, mode: RadioMode, saved: Doc, draft: Doc): boolean =>
  cantRun(caps, mode) && !isOn(saved, mode) && !isOn(draft, mode)

/** Whether `mode` is on in the draft although the radio can't run it. */
export const onButCantRun = (caps: Capabilities, mode: RadioMode, draft: Doc): boolean => cantRun(caps, mode) && isOn(draft, mode)

/** One line of *Not on this radio*: the modes that share a reason. */
export interface Unavailable {
  reason: Reason
  /** Mode names, in page order. */
  modes: string[]
  /** `firmwareNamed`: MMDVM-Host's description of the firmware, as reported. */
  firmware?: string
}

/** The lines of *Not on this radio*, in page order of their first mode;
 * empty when every mode can run or none is known yet. */
export function unavailable(caps: Capabilities): Unavailable[] {
  const rows: Unavailable[] = []
  for (const { name } of RADIO_MODES) {
    const c = caps?.[name]
    const reason = reasonOf(c)
    if (!reason) continue
    const firmware = reason === 'firmwareNamed' ? c!.firmware : undefined
    const row = rows.find((r) => r.reason === reason && r.firmware === firmware)
    if (row) row.modes.push(name)
    else rows.push({ reason, modes: [name], ...(firmware !== undefined && { firmware }) })
  }
  return rows
}
