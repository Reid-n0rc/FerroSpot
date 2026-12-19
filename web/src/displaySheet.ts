// Whether the display settings sheet is open (DisplaySettings.tsx): one
// sheet for the app, opened from the sidebar or the status sheet.
import { createStore } from './store.ts'

export const displaySheet = createStore(false)

/** Open the display settings sheet. */
export const openDisplaySettings = () => displaySheet.set(true)
