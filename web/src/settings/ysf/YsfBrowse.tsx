// *Browse reflectors and rooms* (#424): the browse view over the YSF
// reflector list (#353), with YSF's words. Used by Settings → Network logins (the
// startup reflector) and the YSF link control (the Networks page, the
// Networks card's and the YSF pill's sheets).
import { useMemo } from 'react'
import { t } from '../../i18n/index.ts'
import Browse from '../../links/Browse.tsx'
import type { BrowseLabels } from '../../links/TargetBrowser.tsx'
import { targetKey, type Entry, type Reflectors } from './reflectors.ts'

export interface YsfBrowseProps {
  list?: Reflectors
  /** The reflector or room linked or chosen now, as stored or reported. */
  current?: string
  /** The tag on its row: *Linked now* or *Chosen*. */
  currentTag: string
  /** How the list's keys work, ending with what Enter does. */
  keys: string
  onPick: (entry: Entry) => void
  disabled?: boolean
}

export default function YsfBrowse({ list, current, currentTag, keys, onPick, disabled }: YsfBrowseProps) {
  const targets = useMemo(() => (list ? [...list.ysf, ...list.fcs] : []), [list])
  if (!list || targets.length === 0) return null
  const labels: BrowseLabels = {
    search: t('links.browse.ysf.search'),
    placeholder: t('links.ysf.placeholder'),
    list: t('settings.ysfPick.listLabel'),
    count: (count) => t('links.browse.ysf.count', { count }),
    empty: t('links.browse.ysf.empty'),
    groups: [
      { id: 'ysf', label: t('settings.ysfPick.ysfGroup') },
      { id: 'fcs', label: t('settings.ysfPick.fcsGroup') },
    ],
    current: currentTag,
    keys,
  }
  return (
    <Browse
      mode="ysf"
      button={t('links.browse.ysf.open')}
      title={t('links.browse.ysf.title')}
      targets={targets}
      current={current ? targetKey(current) : undefined}
      labels={labels}
      onPick={(target) => onPick(target as Entry)}
      disabled={disabled}
    />
  )
}
