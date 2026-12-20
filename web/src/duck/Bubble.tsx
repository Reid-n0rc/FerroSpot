// The duck's "Quack!" speech bubble (docs/ux.md "Easter eggs", #372): shown
// on a click while the quack plays, its tail pointing at the duck. It is
// drawn by Bubble.css, in multiples of the duck's size (`--duck-size` on the
// button), so it reads the same at 48 and 68 px; the text stays on one line
// and the bubble sizes to it, whatever the language. Decorative:
// aria-hidden (the button's name already says Quack), no live region, and
// pointer-events: none, so a click always reaches the duck. Its colours are
// theme tokens (--duck-bubble-*; system colours in forced colours).
import { useEffect, useRef } from 'react'
import { t } from '../i18n/index.ts'
import './Bubble.css'
import type { Side } from './place.ts'

// A gentle pop from the tail; none with reduced motion.
const POP: Keyframe[] = [{ opacity: 0, scale: '0.6' }, { opacity: 1, scale: '1.05', offset: 0.7 }, { scale: '1' }]

export default function Bubble({ side, still }: { side: Side; still: boolean }) {
  const ref = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const el = ref.current
    if (el && typeof el.animate === 'function' && !still) el.animate(POP, { duration: 220, easing: 'ease-out' })
    // Once per bubble: a restart mounts a new one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return (
    <span ref={ref} className="duck-bubble" data-testid="duck-bubble" data-side={side} aria-hidden="true">
      {t('duck.quack')}
    </span>
  )
}
