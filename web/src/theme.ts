// Colour theme: follow the system (`prefers-color-scheme`) unless the user
// picked light or dark. The choice is stored in localStorage and applied as
// `data-theme` on <html>; CSS sets `color-scheme` from it, which every
// `light-dark()` token follows. `public/theme-init.js` applies the stored
// choice before the first paint; keep its key and values in step with this file.
import { useEffect } from 'react'
import { createPref, usePref } from './prefs/store.ts'

export type ThemePref = 'system' | 'light' | 'dark'

export const THEME_KEY = 'ferrospot.theme'

const NEXT: Record<ThemePref, ThemePref> = { system: 'light', light: 'dark', dark: 'system' }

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
  return NEXT[pref]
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

/** The theme preference as a shared per-browser pref (prefs/store.ts), so
 * the sidebar toggle, the status sheet and the display settings stay in step. */
export const themePref = createPref<ThemePref>({
  key: THEME_KEY,
  parse: parseThemePref,
  serialize: (pref) => (pref === 'system' ? null : pref),
})

/** The theme preference, persisted, applied to <html>, and kept in step
 * with other tabs. */
export function useThemePref(): [ThemePref, (pref: ThemePref) => void] {
  const [pref, setPref] = usePref(themePref)
  useEffect(() => {
    applyTheme(document.documentElement, pref)
  }, [pref])
  return [pref, setPref]
}
