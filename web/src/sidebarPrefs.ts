// The sidebar's collapsed state, remembered per device (docs/ux.md, "Navigation").

export const SIDEBAR_KEY = 'ferrospot.sidebar'

/** Whether the sidebar was collapsed to its icon rail on this device. */
export function loadCollapsed(storage: Pick<Storage, 'getItem'>): boolean {
  try {
    return storage.getItem(SIDEBAR_KEY) === 'collapsed'
  } catch {
    return false
  }
}

export function saveCollapsed(storage: Pick<Storage, 'setItem' | 'removeItem'>, on: boolean) {
  try {
    if (on) storage.setItem(SIDEBAR_KEY, 'collapsed')
    else storage.removeItem(SIDEBAR_KEY)
  } catch {
    // Not remembered; the choice still applies to this page.
  }
}
