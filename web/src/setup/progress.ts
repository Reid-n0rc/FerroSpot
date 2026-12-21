// The setup's progress on the hotspot (#127, Cygnet's idea 2): the step and
// the settings so far go to `PUT /api/v1/setup/draft` a moment after each
// change and at once on each step, so a reload or a restart of the hotspot
// carries on where the user was. The hotspot keeps no password in it
// (decision 96): a typed one stays in this page's editor only.
import type { CurrentRadio } from '../currentRadio.ts'
import { editor, isDirty, setDraft } from '../settings/store.ts'
import type { Doc } from '../settings/toml.ts'
import { clearSetupDraft, getSetupDraft, saveSetupDraft, SETUP_DRAFT_VERSION } from './api.ts'
import { FIRST_STEP, isStepId, type StepId } from './steps.ts'

/** How long after the last change the progress is saved. */
export const SAVE_DELAY_MS = 1000

let timer: ReturnType<typeof setTimeout> | undefined

/** Where to carry on: the saved step, with the saved settings put into the
 * editor, unless the editor already holds changes of this page (they are
 * newer, and keep a typed password). `again` (System's *Run setup again*)
 * drops the saved progress and starts from the current settings. A draft
 * that can't be read is no draft. */
export async function resume(radio: CurrentRadio, again: boolean): Promise<StepId> {
  if (again) {
    await forget(radio)
    return FIRST_STEP
  }
  let saved: Awaited<ReturnType<typeof getSetupDraft>> = null
  try {
    saved = await getSetupDraft(radio)
  } catch {
    // The saved progress is a convenience: setup starts without it.
  }
  if (!saved) return FIRST_STEP
  if (!isDirty(editor.get())) setDraft(saved.config)
  return isStepId(saved.step) ? saved.step : FIRST_STEP
}

/** Save the step and the settings now; resolves to `true` or a message. */
export function saveNow(radio: CurrentRadio, step: StepId, config: Doc): Promise<true | string> {
  clearTimeout(timer)
  timer = undefined
  return saveSetupDraft(radio, { version: SETUP_DRAFT_VERSION, step, config })
}

/** Save a moment after the last change; `done` gets the outcome. */
export function saveSoon(radio: CurrentRadio, step: StepId, config: Doc, done: (r: true | string) => void): void {
  clearTimeout(timer)
  timer = setTimeout(() => void saveNow(radio, step, config).then(done), SAVE_DELAY_MS)
}

/** Drop the saved progress: setup applied, or started again. */
export function forget(radio: CurrentRadio): Promise<true | string> {
  clearTimeout(timer)
  timer = undefined
  return clearSetupDraft(radio)
}
