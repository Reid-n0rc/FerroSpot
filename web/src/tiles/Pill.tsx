import { Fragment, memo } from 'react'
import type { Tone } from '../status.ts'
import ToneIcon from '../ToneIcon.tsx'

export interface PillProps {
  /** The status bar's tones and colours (`.pill`, status.ts); none for a
   * neutral value such as a frequency. */
  tone?: Tone
  /** What shows: short (`dmrgw`, `BM`, `OK`). */
  text: string
  /** The whole thing in words, shown on hover and read out instead of the
   * short text ("DMRGateway: Running"): the pill never relies on colour,
   * its icon or an abbreviation. */
  state?: string
  /** A lighter word before the text, after a `·` that isn't read out
   * (`Modem · Open`, `DMR · Logged in`, #130). */
  label?: string
  /** Values after the text, each after a `·` that isn't read out
   * (`CC1`, `TS2 313136`). */
  values?: readonly string[]
  /** Shown on hover when there is no `state` (a problem's detail). */
  hint?: string
  /** `sm` in a folded card's header (the default), `md` in the status bar. */
  size?: 'sm' | 'md'
  testId?: string
}

/** A status pill: the tone's colour and symbol, then the text. Small in a
 * folded card's header (#260), full size in the status bar (#186); the same
 * tone rules everywhere. Without `state` its visible words are its
 * accessible name, so a button around it needs no `aria-label` (one that
 * didn't contain those words would fail WCAG 2.5.3). */
function Pill({ tone, text, state, label, values, hint, size = 'sm', testId }: PillProps) {
  return (
    <span
      className={size === 'sm' ? 'pill pill-sm' : 'pill'}
      data-tone={tone ?? 'neutral'}
      data-testid={testId}
      title={state ?? hint}
    >
      {tone && <ToneIcon tone={tone} />}
      {label && (
        <>
          <span className="pill-label">{label}</span>{' '}
          <span aria-hidden="true">· </span>
        </>
      )}
      <bdi className="pill-text" aria-hidden={state ? true : undefined}>
        {text}
      </bdi>
      {values?.map((v) => (
        <Fragment key={v}>
          {' '}
          <span className="pill-value">
            <span aria-hidden="true">· </span>
            {v}
          </span>
        </Fragment>
      ))}
      {state && <span className="visually-hidden">{state}</span>}
    </span>
  )
}

export default memo(Pill)
