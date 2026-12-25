// Settings → Modes follows the radio (#724, modeSupport.ts): a mode's section
// that leaves the page when the radio can't run it, the warning under a
// switch that is on all the same, and the *Not on this radio* block.
import { useId, useState, type ReactNode } from 'react'
import { listAnd } from '../format.ts'
import { t } from '../i18n/index.ts'
import ToneIcon from '../ToneIcon.tsx'
import { Section, SectionHeading, type SectionProps, type WarningProps } from './Fields.tsx'
import { cantRun, leftOut, onButCantRun, radioModeName, unavailable, useCapabilities, type Capabilities, type RadioMode, type Unavailable } from './modeSupport.ts'

/** The section of a mode with its switch (`radioMode` in pages.ts). It is
 * left out while the radio can't run the mode and the mode is off, but never
 * while one of its controls has focus (the answer can arrive while the page
 * is open). On but unable to run, it keeps only the switch, which carries
 * the warning. */
export function RadioSection({ mode, caps, ...props }: SectionProps & { mode: RadioMode; caps: Capabilities }) {
  const [focused, setFocused] = useState(false)
  const { section, editor } = props
  if (!focused && leftOut(caps, mode, editor.saved, editor.draft)) return null
  const shown = cantRun(caps, mode) ? { ...section, fields: section.fields.filter((f) => f.path === `${mode}.enabled`) } : section
  return (
    <div
      className="cfg-mode"
      data-mode={mode}
      onFocus={() => setFocused(true)}
      onBlur={(ev) => {
        if (!ev.currentTarget.contains(ev.relatedTarget)) setFocused(false)
      }}
    >
      <Section {...props} section={shown} />
    </div>
  )
}

/** Under a mode's switch: on, but this radio can't run it. */
export function CantRunWarning({ id, path, editor }: WarningProps) {
  const mode = path[0] as RadioMode
  if (!onButCantRun(useCapabilities(), mode, editor.draft)) return null
  return (
    <span className="cfg-warn" id={id}>
      <ToneIcon tone="warn" />
      <span>{t('settings.modes.cantRun', { mode: radioModeName(mode) })}</span>
    </span>
  )
}

/** Stands in for the firmware's name while the sentence is put together. */
const SLOT = '\u0000'

function reasonText({ reason, modes, firmware }: Unavailable): ReactNode {
  if (reason === 'm17') return t('settings.modes.unavailable.m17')
  if (reason === 'sx1255') return t('settings.modes.unavailable.sx1255', { modes: listAnd(modes) })
  if (reason === 'firmware') return t('settings.modes.unavailable.firmware', { modes: listAnd(modes) })
  // The firmware's own description, as reported: never translated.
  const [before, after] = t('settings.modes.unavailable.firmwareNamed', { modes: listAnd(modes), firmware: SLOT }).split(SLOT)
  return (
    <>
      {before}
      <span translate="no">{firmware}</span>
      {after}
    </>
  )
}

/** The modes this radio can't run, once each, with the reason; nothing when
 * every mode can run or none is known yet. No link or button: there is
 * nothing to do about it on this page. */
export function NotOnThisRadio({ caps }: { caps: Capabilities }) {
  const id = useId()
  const rows = unavailable(caps)
  if (rows.length === 0) return null
  return (
    <section className="cfg-section cfg-unavailable" aria-labelledby={id}>
      <SectionHeading id={id}>{t('settings.modes.unavailableTitle')}</SectionHeading>
      {rows.map((r) => (
        <p key={`${r.reason}|${r.firmware ?? ''}`}>{reasonText(r)}</p>
      ))}
    </section>
  )
}
