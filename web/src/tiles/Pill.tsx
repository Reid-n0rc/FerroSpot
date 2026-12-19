import { memo } from 'react'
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
  testId?: string
}

/** A small summary pill for a folded card's header (#260): the tone's colour
 * and symbol, then the text. Same tone rules as the status bar's pills. */
function Pill({ tone, text, state, testId }: PillProps) {
  return (
    <span className="pill pill-sm" data-tone={tone ?? 'neutral'} data-testid={testId} title={state}>
      {tone && <ToneIcon tone={tone} />}
      <bdi className="pill-text" aria-hidden={state ? true : undefined}>
        {text}
      </bdi>
      {state && <span className="visually-hidden">{state}</span>}
    </span>
  )
}

export default memo(Pill)
