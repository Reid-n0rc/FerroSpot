// The setup's progress on the hotspot (#127, Cygnet's idea 2): the step and
// the settings so far go to `PUT /api/v1/setup/draft` a moment after each
// change and at once on each step, so a reload or a restart of the hotspot
// carries on where the user was. The hotspot keeps no password in it
// (decision 96): a typed one stays in this page's editor only.
//
// The writes go one at a time, in the order asked: a save waits for the
// write before it, and of the saves waiting only the newest is sent. So an
// older save can't land after a newer one, and once the progress is dropped
// (`forget`, after the apply), no save still on its way brings it back.
import type { CurrentRadio } from '../currentRadio.ts'
import { editor, isDirty, setDraft } from '../settings/store.ts'
import type { Doc } from '../settings/toml.ts'
import { clearSetupDraft, getSetupDraft, saveSetupDraft, SETUP_DRAFT_VERSION, type SetupDraft } from './api.ts'
import { FIRST_STEP, isStepId, type StepId } from './steps.ts'

/** How long after the last change the progress is saved. */
export const SAVE_DELAY_MS = 1000

let timer: ReturnType<typeof setTimeout> | undefined

/** Where to carry on: the saved step, with the saved settings put into the
 * editor, unless the editor already holds changes of this page (they are
 * newer, and keep a typed password). `again` (System's *Run setup again*)
 * drops the saved progress and starts from the current settings. A draft
 * that can't be read is no draft. `restored` says the editor now holds the
 * saved settings, which have no typed password (decision 96). */
export async function resume(radio: CurrentRadio, again: boolean): Promise<{ step: StepId; restored: boolean }> {
  const start = { step: FIRST_STEP, restored: false }
  if (again) {
    await forget(radio)
    return start
  }
  let saved: Awaited<ReturnType<typeof getSetupDraft>> = null
  try {
    // After any write still on its way, so it reads what was saved last.
    saved = await after(() => getSetupDraft(radio))
  } catch {
    // The saved progress is a convenience: setup starts without it.
  }
  if (!saved) return start
  const restored = !isDirty(editor.get())
  if (restored) setDraft(saved.config)
  return { step: isStepId(saved.step) ? saved.step : FIRST_STEP, restored }
}

type Outcome = true | string

/** The last write asked for: the next one starts once it has ended. */
let last: Promise<unknown> = Promise.resolve()

/** The newest save waiting for its turn, and who waits for its outcome. */
let waiting: { radio: CurrentRadio; draft: SetupDraft; done: ((r: Outcome) => void)[] } | undefined

/** Run `write` once every write asked for before it has ended, whatever
 * their outcome. */
function after<T>(write: () => Promise<T>): Promise<T> {
  const next = last.then(write)
  last = next.catch(() => undefined)
  return next
}

/** Save the step and the settings as soon as the write before has ended;
 * resolves to `true` or a message. A newer save asked for meanwhile is
 * sent instead, and this one resolves to its outcome. */
export function saveNow(radio: CurrentRadio, step: StepId, config: Doc): Promise<Outcome> {
  clearTimeout(timer)
  timer = undefined
  const draft: SetupDraft = { version: SETUP_DRAFT_VERSION, step, config }
  return new Promise((resolve) => {
    if (waiting) {
      Object.assign(waiting, { radio, draft })
      waiting.done.push(resolve)
      return
    }
    const mine = { radio, draft, done: [resolve] }
    waiting = mine
    void after(async () => {
      // Dropped by `forget` while it waited.
      if (waiting !== mine) return
      waiting = undefined
      const r = await saveSetupDraft(mine.radio, mine.draft)
      for (const done of mine.done) done(r)
    })
  })
}

/** Save a moment after the last change; `done` gets the outcome. */
export function saveSoon(radio: CurrentRadio, step: StepId, config: Doc, done: (r: Outcome) => void): void {
  clearTimeout(timer)
  timer = setTimeout(() => void saveNow(radio, step, config).then(done), SAVE_DELAY_MS)
}

/** Drop the saved progress: setup applied, or started again. A save not
 * yet sent is dropped too (it resolves to `true`: nothing is lost); one
 * on its way is let finish first, so it can't land after this. */
export function forget(radio: CurrentRadio): Promise<Outcome> {
  clearTimeout(timer)
  timer = undefined
  const dropped = waiting
  waiting = undefined
  for (const done of dropped?.done ?? []) done(true)
  return after(() => clearSetupDraft(radio))
}
