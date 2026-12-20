// The first-start card's links (#109, dashboard/FirstStart.tsx). Its texts
// are in the catalogue, under dashboard.firstStart.* in i18n/en.json
// (docs/i18n.md).
import { REPO_URL } from '../about/info.ts'

/** Where *Set up your station* goes: the settings, whose first page is the
 * station. */
export const SETUP_PATH = '/settings'

/** The quick start's step that writes the first config by hand, for as long
 * as the settings can't be edited in the browser (#40, #125). It points at
 * `main`, like the About page's links, so a hotspot on an older image can
 * land on a newer version of the step; accepted until docs ship per release. */
export const QUICK_START_URL = `${REPO_URL}/blob/main/docs/quick-start.md#41-directories-and-the-first-config`
