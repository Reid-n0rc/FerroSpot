// The rusty duck itself (docs/ux.md "Easter eggs"), loaded by DuckHost after
// the page is idle. Now and then it waddles into empty space in the main
// area, stays a few seconds and leaves; a click plays a quack and it hops
// away. It is a plain button at the end of <main>, so keyboard users reach
// it after the page's own controls and it never takes focus.
import { useEffect, useRef, useState } from 'react'
import { t } from '../i18n/index.ts'
import DuckIcon from './DuckIcon.tsx'
import { boxFree, duckSize, findSpot, type Spot } from './place.ts'
import { prefetchQuack, quack } from './quack.ts'
import { createSchedule, TIMING, type Schedule, type Timing } from './schedule.ts'

/** While on screen, the spot is checked again this often (a card grew,
 * a sheet opened): anything under the duck sends it away. */
export const RECHECK_MS = 1_000

const still = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

const hit = (x: number, y: number) => document.elementsFromPoint(x, y)
const style = (el: Element) => getComputedStyle(el)
const mainArea = () => document.getElementById('main')
const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16

/** Where the duck stands this visit, and how big it is. */
interface Visit extends Spot {
  size: number
}

// A pop and a one-time wiggle, so it gets noticed (#369); none with
// reduced motion.
const ARRIVE: Keyframe[] = [
  { opacity: 0, transform: 'scale(0.6) rotate(-10deg)' },
  { opacity: 1, transform: 'scale(1.08) rotate(9deg)' },
  { transform: 'rotate(-7deg)' },
  { transform: 'rotate(4deg)' },
  { transform: 'none' },
]
const HOP: Keyframe[] = [{ transform: 'none' }, { opacity: 1, transform: 'translateY(-14px)' }, { opacity: 0 }]

export default function Duck({ timing }: { timing?: Partial<Timing> }) {
  const [spot, setSpot] = useState<Visit | null>(null)
  const button = useRef<HTMLButtonElement>(null)
  const hovered = useRef(false)
  const leaving = useRef(false)
  const schedule = useRef<Schedule | null>(null)

  useEffect(() => {
    const s = createSchedule({
      timing: { ...TIMING, ...timing },
      random: Math.random,
      visible: () => document.visibilityState !== 'hidden',
      show: () => {
        const main = mainArea()
        // Its size for this visit, from the viewport (place.ts duckSize).
        const size = duckSize(window.innerWidth, rem())
        const at =
          main &&
          findSpot(main, {
            random: Math.random,
            hit,
            style,
            size,
            viewport: { width: window.innerWidth, height: window.innerHeight },
          })
        if (!at) return false
        leaving.current = false
        setSpot({ ...at, size })
        // The recorded quack, once, now that someone may click it.
        void prefetchQuack()
        return true
      },
      hide: () => away(),
      held: () => hovered.current || document.activeElement === button.current,
    })
    schedule.current = s
    const onVisibility = () => s.visibilityChanged()
    document.addEventListener('visibilitychange', onVisibility)
    s.start()
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      s.stop()
    }
    // The timing is the page's, read once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /** Off the screen; focus, if the duck had it, goes back to the page. */
  function away() {
    if (button.current && document.activeElement === button.current) mainArea()?.focus({ preventScroll: true })
    hovered.current = false
    setSpot(null)
  }
  function leave() {
    away()
    schedule.current?.left()
  }

  // On screen: arrive, and leave when the page moves or fills in under it.
  useEffect(() => {
    if (!spot) return
    const el = button.current
    if (el && typeof el.animate === 'function' && !still()) {
      el.animate(ARRIVE, { duration: 1_100, easing: 'ease-out' })
    }
    const check = setInterval(() => {
      const main = mainArea()
      if (!main || !boxFree(spot, main, hit, style, el, spot.size)) leave()
    }, RECHECK_MS)
    window.addEventListener('resize', leave)
    document.addEventListener('scroll', leave, { capture: true, passive: true })
    return () => {
      clearInterval(check)
      window.removeEventListener('resize', leave)
      document.removeEventListener('scroll', leave, { capture: true })
    }
    // leave() only reads refs and setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spot])

  if (!spot) return null

  const onClick = () => {
    if (leaving.current) return
    leaving.current = true
    quack()
    const el = button.current
    if (el && typeof el.animate === 'function' && !still()) {
      el.animate(HOP, { duration: 450, easing: 'ease-out', fill: 'forwards' }).finished.then(leave, leave)
    } else {
      leave()
    }
  }

  return (
    <button
      ref={button}
      type="button"
      aria-label={t('duck.button')}
      data-testid="duck"
      onClick={onClick}
      onPointerEnter={() => (hovered.current = true)}
      onPointerLeave={() => (hovered.current = false)}
      style={{
        position: 'fixed',
        left: spot.x,
        top: spot.y,
        width: spot.size,
        height: spot.size,
        padding: 0,
        border: 0,
        borderRadius: 8,
        background: 'transparent',
        color: 'var(--fg)',
        cursor: 'pointer',
        zIndex: 1,
      }}
    >
      <DuckIcon />
    </button>
  )
}
