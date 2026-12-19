// The first-start card's texts and links (#109, dashboard/FirstStart.tsx),
// kept apart from the component so they can move to translations as they
// are (NFR-14).
import { REPO_URL } from '../about/info.ts'

/** Where *Set up your station* goes: the settings, whose first page is the
 * station. */
export const SETUP_PATH = '/settings'

/** The quick start's step that writes the first config by hand, for as long
 * as the settings can't be edited in the browser (#40, #125). It points at
 * `main`, like the About page's links, so a hotspot on an older image can
 * land on a newer version of the step; accepted until docs ship per release. */
export const QUICK_START_URL = `${REPO_URL}/blob/main/docs/quick-start.md#41-directories-and-the-first-config`

/** Every text the card shows, in one place: whole sentences, never built
 * from pieces, so they can move to translations as they are (NFR-14). */
export const FIRST_START_TEXT = {
  title: 'Station setup',
  chip: 'Not set up',
  setupLink: 'Set up your station',
  /** For someone signed in: what is missing and what to do. */
  owner:
    'This hotspot has no settings yet, so it is not on the air. Set up your station: your callsign, DMR ID, radio and networks.',
  /** Until the settings editor lands (#40, #125): the way that works today. */
  meanwhile:
    'Settings can’t be saved from the browser yet. See step 4.1 of the quick start for how to write the settings file on the hotspot until then.',
  quickStartLink: 'Quick start, step 4.1',
  newTab: '(opens in a new tab)',
  /** For an anonymous viewer: no config status (decision 53), only that the
   * live status has no station settings, which also covers a config with a
   * mistake. */
  viewer:
    'This hotspot isn’t on the air yet: it has no working station settings. Its owner can sign in to set it up.',
} as const
