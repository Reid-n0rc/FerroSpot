// Colour theme: follow the system (`prefers-color-scheme`) unless the user
// picked light or dark. The choice is stored in localStorage and applied as
// `data-theme` on <html>; CSS sets `color-scheme` from it, which every
// `light-dark()` token follows. `public/theme-init.js` applies the stored
// choice before the first paint; keep its key and values in step with this file.
import { useCallback, useEffect, useState } from 'react'

export type ThemePref = 'system' | 'light' | 'dark'

export const THEME_KEY = 'ferrospot.theme'

const ORDER: readonly ThemePref[] = ['system', 'light', 'dark']

const LABEL: Record<ThemePref, string> = {
  system: 'System',
  light: 'Light',
  dark: 'Dark',
}

/** A stored value, or `system` for anything missing or unknown. */
export function parseThemePref(stored: string | null | undefined): ThemePref {
  return stored === 'light' || stored === 'dark' ? stored : 'system'
}

/** The toggle cycles system → light → dark → system. */
export function nextThemePref(pref: ThemePref): ThemePref {
  return ORDER[(ORDER.indexOf(pref) + 1) % ORDER.length]
}

export function themeLabel(pref: ThemePref): string {
  return LABEL[pref]
}

/** Set or clear `data-theme`; `system` leaves it to `prefers-color-scheme`. */
export function applyTheme(root: HTMLElement, pref: ThemePref): void {
  if (pref === 'system') {
    root.removeAttribute('data-theme')
  } else {
    root.setAttribute('data-theme', pref)
  }
}

/** The stored preference. Storage can throw (disabled, private mode); the
 * theme then follows the system. */
export function loadThemePref(storage: Pick<Storage, 'getItem'>): ThemePref {
  try {
    return parseThemePref(storage.getItem(THEME_KEY))
  } catch {
    return 'system'
  }
}

/** Remember the preference; `system` forgets it. Failures are ignored: the
 * theme still applies to this page, it just isn't remembered. */
export function saveThemePref(
  storage: Pick<Storage, 'setItem' | 'removeItem'>,
  pref: ThemePref,
): void {
  try {
    if (pref === 'system') {
      storage.removeItem(THEME_KEY)
    } else {
      storage.setItem(THEME_KEY, pref)
    }
  } catch {
    // Not remembered.
  }
}

/** The theme preference, persisted, applied to <html>, and kept in step
 * with other tabs. */
export function useThemePref(): [ThemePref, (pref: ThemePref) => void] {
  const [pref, setPrefState] = useState(() => loadThemePref(window.localStorage))
  useEffect(() => {
    applyTheme(document.documentElement, pref)
  }, [pref])
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      // `key` is null when another tab clears all storage.
      if (e.key === THEME_KEY || e.key === null) {
        setPrefState(loadThemePref(window.localStorage))
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])
  const setPref = useCallback((next: ThemePref) => {
    saveThemePref(window.localStorage, next)
    setPrefState(next)
  }, [])
  return [pref, setPref]
}
