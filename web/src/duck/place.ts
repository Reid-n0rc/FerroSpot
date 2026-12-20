// Where the duck may stand (docs/ux.md "Easter eggs"): only on empty space
// in the main area. A spot counts as empty when every sampled point of the
// duck's box hits only `<main>` and plain layout boxes inside it: no text,
// control, image, card (anything with a background, border or shadow) and
// nothing outside `<main>` on top (the status bar, the sidebar, a sheet).

/** The duck's box on a phone, in CSS pixels: the smallest it gets. */
export const DUCK_SIZE = 48
/** The largest box, on a wide desktop window. */
export const DUCK_MAX = 68

/** The duck's box for a viewport `width` (CSS px) and root font size: like
 * `clamp(48px, 2rem + 2.5vw, 68px)`, so about 48 px on a phone, 64 px on a
 * 1280 px window and 68 px on a full-HD one (#369). Read once per visit. */
export function duckSize(width: number, rem = 16): number {
  return Math.round(Math.min(DUCK_MAX, Math.max(DUCK_SIZE, 2 * rem + 0.025 * width)))
}
/** Kept clear around the box, so it never touches a card's edge. */
export const MARGIN = 8

export interface Spot {
  x: number
  y: number
}

export type HitTest = (x: number, y: number) => readonly Element[]
export type StyleOf = (el: Element) => Pick<CSSStyleDeclaration, 'backgroundColor' | 'backgroundImage' | 'borderWidth' | 'boxShadow'>

/** Elements that are content whatever they look like (text elements are
 * caught by their own text). */
const CONTENT = new Set(
  'A BUTTON INPUT SELECT TEXTAREA LABEL SUMMARY DETAILS IMG SVG CANVAS VIDEO IFRAME LI TABLE PRE NAV ASIDE HEADER FOOTER DIALOG'.split(' '),
)

// `tabpanel`: the phone dashboard's swipe pages (`.pager-page`) are tab
// panels that fill the page below their cards, so without it the duck
// never found room on a phone.
const LAYOUT_ROLES = new Set(['', 'none', 'presentation', 'region', 'main', 'tabpanel'])

/** Fully transparent: `transparent` or any `rgba(…, 0)`. */
const clear = (colour: string) => colour === '' || colour === 'transparent' || /,\s*0(\.0*)?\s*\)$/.test(colour)

const ownText = (el: Element) =>
  [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').trim() !== '')

/** A box that only lays things out and draws nothing of its own. */
export function layoutOnly(el: Element, style: StyleOf): boolean {
  if (CONTENT.has(el.tagName.toUpperCase())) return false
  if (!LAYOUT_ROLES.has(el.getAttribute('role') ?? '')) return false
  if (el.hasAttribute('tabindex') || el.hasAttribute('contenteditable') || ownText(el)) return false
  const s = style(el)
  return (
    clear(s.backgroundColor) &&
    (s.backgroundImage || 'none') === 'none' &&
    // `0px`, or one width per side: any digit but 0 is a border.
    !/[1-9]/.test(s.borderWidth) &&
    (s.boxShadow || 'none') === 'none'
  )
}

/** The stack at one point (topmost first) is empty main-area space. Elements
 * inside `ignore` (the duck itself) don't count. */
export function freeStack(stack: readonly Element[], main: Element, style: StyleOf, ignore?: Element | null) {
  for (const el of stack) {
    if (el === main) return true
    if (ignore?.contains(el)) continue
    if (!main.contains(el) || !layoutOnly(el, style)) return false
  }
  return false
}

/** Points this far apart cover the box, so even a short label between two
 * of them is hit. */
export const STEP = 8

/** Offsets from the box's corner that cover it and its margin, edges included. */
export function samples(size = DUCK_SIZE, margin = MARGIN): number[] {
  const out: number[] = []
  for (let d = -margin; d < size + margin - 1; d += STEP) out.push(d)
  out.push(size + margin - 1)
  return out
}

/** A box in viewport pixels. */
export interface Rect extends Spot {
  width: number
  height: number
}

/** The sampled points of `r`, with `margin` around it. */
const points = (r: Rect, margin = MARGIN) =>
  samples(r.width, margin).flatMap((dx) => samples(r.height, margin).map((dy) => [r.x + dx, r.y + dy] as const))

/** Every sampled point of `r`, with its margin, is empty. */
export function rectFree(r: Rect, main: Element, hit: HitTest, style: StyleOf, ignore?: Element | null): boolean {
  return points(r).every(([x, y]) => freeStack(hit(x, y), main, style, ignore))
}

/** Every sampled point of a `size` box at `spot`, with its margin, is empty. */
export function boxFree(
  spot: Spot,
  main: Element,
  hit: HitTest,
  style: StyleOf,
  ignore?: Element | null,
  size = DUCK_SIZE,
): boolean {
  return rectFree({ ...spot, width: size, height: size }, main, hit, style, ignore)
}

// --- The "Quack!" speech bubble (#372) -------------------------------------

/** Where the bubble goes against the duck. */
export type Side = 'right' | 'left' | 'above'

/** The bubble's measures. Its text is on the UI's type scale, like the
 * pills (600 weight): --text-xs beside a small duck, --text-sm from
 * `smFrom` px, so it still grows with the duck. Line height and padding are
 * of that font (em; a pill's 28 px box at 12 px); where it stands and its
 * tail are multiples of the duck's size (`--duck-size`). Bubble.css draws it
 * with these (Duck.test.tsx checks); the free-space check uses them too. */
export const BUBBLE = {
  /** The type-scale step (tokens.css) by duck size, in rem. */
  xs: 0.75,
  sm: 0.875,
  smFrom: 60,
  /** Line height and padding, em. */
  line: 1.5,
  padX: 0.8,
  padY: 0.33,
  /** The tail's side and how far it sticks out, of the duck's size. */
  tail: 0.15,
  tailOut: 0.09,
  /** Its near edge against the duck's box, of the duck's size: left of
   * the bill, right of the head, above the head; its middle at eye height. */
  right: 0.86,
  left: 0.32,
  above: 0.2,
  mid: 0.33,
}

export interface BubbleSize {
  width: number
  height: number
}

/** The type-scale step of the bubble's text beside a duck of `size` px. */
export const bubbleStep = (size: number): 'xs' | 'sm' => (size >= BUBBLE.smFrom ? 'sm' : 'xs')

/** The bubble around a text `textEm` wide at 1 em, for a duck of `size` px
 * and a root font of `rem` px (with its 1 px edge). */
export function bubbleSize(size: number, textEm: number, rem = 16): BubbleSize {
  const font = BUBBLE[bubbleStep(size)] * rem
  return {
    width: Math.ceil(font * (textEm + 2 * BUBBLE.padX) + 2),
    height: Math.ceil(font * (BUBBLE.line + 2 * BUBBLE.padY) + 2),
  }
}

/** The bubble's box beside a duck at `spot`. */
export function bubbleRect(spot: Spot, size: number, side: Side, b: BubbleSize): Rect {
  const y = Math.round(spot.y + size * BUBBLE.mid - b.height / 2)
  if (side === 'right') return { x: Math.round(spot.x + size * BUBBLE.right), y, ...b }
  if (side === 'left') return { x: Math.round(spot.x + size * BUBBLE.left - b.width), y, ...b }
  return { x: Math.round(spot.x + (size - b.width) / 2), y: Math.round(spot.y + size * BUBBLE.above - b.height), ...b }
}

/** The sides to try, in order: the reading direction's "after" side first. */
export const sidesFor = (rtl: boolean): Side[] => (rtl ? ['left', 'right', 'above'] : ['right', 'left', 'above'])

/** Wholly inside the viewport, so the bubble never makes the page scroll. */
const inView = (r: Rect, v: Viewport) => r.x >= 0 && r.y >= 0 && r.x + r.width <= v.width && r.y + r.height <= v.height

/** Controls a bubble may never cover, even where it least overlaps content. */
const CONTROL = 'a,button,input,select,textarea,summary,label,[tabindex]:not([tabindex="-1"]),[role=button],[role=tab],[role=switch]'

export interface SideOptions {
  hit: HitTest
  style: StyleOf
  viewport: Viewport
  rtl: boolean
  /** The duck itself, which the bubble may overlap. */
  ignore?: Element | null
}

/** The sides inside the viewport, in the order of sidesFor(), with boxes. */
const sides = (spot: Spot, size: number, b: BubbleSize, o: SideOptions) =>
  sidesFor(o.rtl)
    .map((side) => ({ side, r: bubbleRect(spot, size, side, b) }))
    .filter((f) => inView(f.r, o.viewport))

/** The first side whose bubble box is empty, or null. */
export function freeSide(spot: Spot, size: number, b: BubbleSize, main: Element, o: SideOptions): Side | null {
  return sides(spot, size, b, o).find((f) => rectFree(f.r, main, o.hit, o.style, o.ignore))?.side ?? null
}

/** Where a click's bubble goes (docs/ux.md "Easter eggs"): the first empty
 * side (on a tablet or desktop the one kept when the duck was placed, unless
 * the page changed); else, on a crowded phone page, the side inside the
 * viewport that covers the least content and no control at all; else null,
 * and the duck just quacks. */
export function bubbleSide(spot: Spot, size: number, b: BubbleSize, main: Element, o: SideOptions): Side | null {
  const free = freeSide(spot, size, b, main, o)
  if (free) return free
  let best: Side | null = null
  let least = Infinity
  for (const { side, r } of sides(spot, size, b, o)) {
    let covered = 0
    for (const [x, y] of points(r, 0)) {
      const stack = o.hit(x, y)
      if (freeStack(stack, main, o.style, o.ignore)) continue
      if (stack.some((el) => !o.ignore?.contains(el) && el.closest(CONTROL))) {
        covered = Infinity
        break
      }
      covered++
    }
    if (covered < least) [best, least] = [side, covered]
  }
  return best
}

export interface Viewport {
  width: number
  height: number
}

export interface FindOptions {
  random: () => number
  hit: HitTest
  style: StyleOf
  viewport: Viewport
  /** The duck's box this visit (duckSize()). */
  size?: number
  tries?: number
  /** On a tablet or desktop: room for the speech bubble beside the duck,
   * on the first free side of sidesFor(rtl). */
  bubble?: BubbleSize
  rtl?: boolean
}

/** A spot, and the side kept free for the bubble. */
export interface Placed extends Spot {
  side?: Side
}

/** The fallback scan's grid, in CSS pixels. */
export const SCAN = 2 * STEP

/** A random empty spot for the duck in `main`'s visible part, or null when
 * there is none (the duck skips this visit). First `tries` random spots;
 * then, since a phone dashboard has only a few small gaps that random tries
 * rarely hit (about 1 % of an iPhone 15's main area, #366), every spot on a
 * `SCAN` grid in random order. A miss usually costs one hit test, so even a
 * full desktop page is a few thousand. */
export function findSpot(
  main: Element,
  { random, hit, style, viewport, size = DUCK_SIZE, tries = 12, bubble, rtl = false }: FindOptions,
): Placed | null {
  // The duck's box is free and, when asked, one side for its bubble.
  const fits = (spot: Spot): Placed | null => {
    if (!boxFree(spot, main, hit, style, null, size)) return null
    if (!bubble) return spot
    const side = freeSide(spot, size, bubble, main, { hit, style, viewport, rtl })
    return side && { ...spot, side }
  }
  const r = main.getBoundingClientRect()
  const left = Math.max(r.left, 0) + MARGIN
  const top = Math.max(r.top, 0) + MARGIN
  const width = Math.min(r.right, viewport.width) - MARGIN - size - left
  const height = Math.min(r.bottom, viewport.height) - MARGIN - size - top
  if (width < 0 || height < 0) return null
  for (let i = 0; i < tries; i++) {
    const placed = fits({ x: Math.round(left + random() * width), y: Math.round(top + random() * height) })
    if (placed) return placed
  }
  const grid: Spot[] = []
  for (let dy = 0; dy <= height; dy += SCAN) {
    for (let dx = 0; dx <= width; dx += SCAN) grid.push({ x: Math.round(left + dx), y: Math.round(top + dy) })
  }
  // Fisher-Yates, so the duck doesn't always take the first gap.
  for (let i = grid.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[grid[i], grid[j]] = [grid[j]!, grid[i]!]
  }
  for (const spot of grid) {
    const placed = fits(spot)
    if (placed) return placed
  }
  return null
}
