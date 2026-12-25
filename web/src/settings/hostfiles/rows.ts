// Settings → Host files (#740, #741): the page is one row per host file the
// image uses, in the order of fs-ux's UI criteria (line 1), whether its mode
// is on or off. A row holds what can be set for that list; the settings
// editor draws the fields as it does anywhere else (Fields.tsx). A list with
// nothing to set yet has a row with nothing to open: no disabled control and
// no "coming soon" (the split note under the criteria).
import type { HostFileId } from '../../system/api.ts'
import type { FieldSpec, Key } from '../pages.ts'

export interface HostfileRow {
  /** Names the row in a link: `/settings/hostfiles#m17`. */
  id: string
  name: Key
  /** The list's line in the System report (`GET /api/v1/system`), where the
   * report has one: its entries and when it was checked. */
  file?: HostFileId
  /** What an open row holds, in order. */
  fields: FieldSpec[]
}

export const HOSTFILE_ROWS: readonly HostfileRow[] = [
  {
    id: 'dmr-ids',
    name: 'system.hostfiles.name.dmrIds',
    file: 'dmr_ids',
    fields: [
      { path: 'hostfiles.dmr_ids.enabled', label: 'settings.hostfiles.dmrIds', help: 'settings.hostfiles.dmrIdsHelp' },
      { path: 'hostfiles.dmr_ids.url', label: 'settings.hostfiles.dmrIdsUrl', mono: true },
    ],
  },
  {
    id: 'talkgroups',
    name: 'system.hostfiles.name.talkgroups',
    file: 'talkgroups',
    fields: [
      {
        path: 'hostfiles.talkgroups.enabled',
        label: 'settings.hostfiles.talkgroups',
        help: 'settings.hostfiles.talkgroupsHelp',
        tip: 'settings.hostfiles.talkgroupsTip',
      },
      { path: 'hostfiles.talkgroups.url', label: 'settings.hostfiles.talkgroupsUrl', mono: true },
    ],
  },
  { id: 'ysf', name: 'system.hostfiles.name.ysfHosts', file: 'ysf_hosts', fields: [] },
  { id: 'fcs', name: 'system.hostfiles.name.fcsRooms', file: 'fcs_rooms', fields: [] },
  { id: 'dextra', name: 'system.hostfiles.name.dextra', fields: [] },
  { id: 'dcs', name: 'system.hostfiles.name.dcs', fields: [] },
  { id: 'dplus', name: 'system.hostfiles.name.dplus', fields: [] },
  { id: 'xlx', name: 'system.hostfiles.name.xlx', fields: [] },
  { id: 'm17', name: 'system.hostfiles.name.m17', fields: [] },
  { id: 'p25', name: 'system.hostfiles.name.p25', fields: [] },
  { id: 'nxdn', name: 'system.hostfiles.name.nxdn', fields: [] },
]

/** The row a link's fragment names (`#m17`), if any. */
export function linkedRow(hash: string): HostfileRow | undefined {
  return HOSTFILE_ROWS.find((r) => `#${r.id}` === hash)
}
