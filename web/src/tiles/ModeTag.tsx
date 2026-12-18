import { memo } from 'react'
import { modeKey } from '../statusBar.ts'

/** A mode label with its hue (`--mode-dmr` …): the colour only repeats the text. */
function ModeTag({ mode, label }: { mode: string; label?: string }) {
  return (
    <span className="mode-tag" data-mode={modeKey(mode)}>
      {label ?? mode}
    </span>
  )
}

export default memo(ModeTag)
