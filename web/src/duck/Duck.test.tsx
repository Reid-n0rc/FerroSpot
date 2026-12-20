// The duck on a page: when it comes and goes, where, and what a click does.
import { readFileSync } from 'node:fs'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import DisplaySettings from '../DisplaySettings.tsx'
import Duck, { RECHECK_MS } from './Duck.tsx'
import DuckHost from './DuckHost.tsx'
import { DUCK_KEY, duckPref } from './pref.ts'
import { resetQuack } from './quack.ts'
import { FakeAudio } from './test-audio.ts'

const TIMING = { first: 1_000, show: [5_000, 5_000], gap: [60_000, 60_000] } as const
const NAME = 'Rubber duck antenna. Quack!'

let under: () => Element[]

function mount(ui = <Duck timing={TIMING} />) {
  const r = render(
    <main id="main" tabIndex={-1}>
      <div id="card" style={{ backgroundColor: 'rgb(255, 255, 255)' }}>
        <p>Last heard</p>
      </div>
      {ui}
    </main>,
  )
  const main = document.getElementById('main')!
  main.getBoundingClientRect = () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 }) as DOMRect
  under = () => [main]
  return { ...r, main, card: document.getElementById('card')! }
}

const duck = () => screen.queryByRole('button', { name: NAME })
const tick = (ms: number) => act(() => void vi.advanceTimersByTime(ms))

function media(matching: string[]) {
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: matching.includes(q) }))
}

const fetched = vi.fn(async () => new Response(new Uint8Array([1])))

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('AudioContext', FakeAudio)
  vi.stubGlobal('fetch', fetched)
  document.elementsFromPoint = (() => under()) as typeof document.elementsFromPoint
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  resetQuack()
  FakeAudio.made = 0
  FakeAudio.started = []
  FakeAudio.played = []
  fetched.mockClear()
  delete (HTMLElement.prototype as Partial<HTMLElement>).animate
  delete window.__ferrospotDuck
  window.localStorage.clear()
  act(() => duckPref.set(true))
})

describe('the duck', () => {
  it('comes after the first wait, stays its time and leaves', () => {
    mount()
    tick(999)
    expect(duck()).toBeNull()
    tick(1)
    const button = duck()!
    expect(button).toHaveAttribute('type', 'button')
    expect(button.style.position).toBe('fixed')
    // Sized for this viewport (jsdom's 1024 px window): 2rem + 2.5vw.
    expect(button.style.width).toBe('58px')
    expect(button.style.height).toBe('58px')
    // Last in main, so it comes after the page's own controls.
    expect(document.getElementById('main')!.lastElementChild).toBe(button)
    tick(4_999)
    expect(duck()).not.toBeNull()
    tick(1)
    expect(duck()).toBeNull()
    tick(60_000)
    expect(duck()).not.toBeNull()
  })

  it('fetches the recorded quack only once it appears, never at load (#369)', () => {
    mount()
    tick(999)
    expect(fetched).not.toHaveBeenCalled()
    tick(1)
    expect(duck()).not.toBeNull()
    expect(fetched).toHaveBeenCalledTimes(1)
    // Later visits reuse it.
    tick(5_000)
    tick(60_000)
    expect(duck()).not.toBeNull()
    expect(fetched).toHaveBeenCalledTimes(1)
  })

  it('quacks only when clicked, then leaves', () => {
    mount()
    tick(1_000)
    tick(4_000)
    expect(FakeAudio.made).toBe(0)
    fireEvent.click(duck()!)
    expect(FakeAudio.made).toBe(1)
    expect(FakeAudio.started).toHaveLength(1)
    expect(duck()).toBeNull()
    // The next visit only after a full gap.
    tick(59_999)
    expect(duck()).toBeNull()
    tick(1)
    expect(duck()).not.toBeNull()
  })

  it('gives focus back to the page when it leaves focused', () => {
    const { main } = mount()
    tick(1_000)
    duck()!.focus()
    fireEvent.click(duck()!)
    expect(document.activeElement).toBe(main)
  })

  it('stays while focused or under the pointer', () => {
    mount()
    tick(1_000)
    fireEvent.pointerEnter(duck()!)
    tick(20_000)
    expect(duck()).not.toBeNull()
    fireEvent.pointerLeave(duck()!)
    duck()!.focus()
    tick(20_000)
    expect(duck()).not.toBeNull()
    duck()!.blur()
    tick(1_000)
    expect(duck()).toBeNull()
  })

  it('skips the visit when there is no empty space', () => {
    const { card } = mount()
    under = () => [card]
    tick(1_000)
    expect(duck()).toBeNull()
  })

  it('leaves when content moves under it, the window resizes or the page scrolls', () => {
    const { card, main } = mount()
    tick(1_000)
    under = () => [card, main]
    tick(RECHECK_MS)
    expect(duck()).toBeNull()

    under = () => [main]
    tick(60_000)
    expect(duck()).not.toBeNull()
    act(() => void window.dispatchEvent(new Event('resize')))
    expect(duck()).toBeNull()

    tick(60_000)
    expect(duck()).not.toBeNull()
    act(() => void main.dispatchEvent(new Event('scroll')))
    expect(duck()).toBeNull()
  })

  it('leaves when the tab is hidden and only counts visible time', () => {
    mount()
    let state: DocumentVisibilityState = 'hidden'
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => state)
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    tick(10_000)
    expect(duck()).toBeNull()
    state = 'visible'
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    tick(1_000)
    expect(duck()).not.toBeNull()
    state = 'hidden'
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    expect(duck()).toBeNull()
  })

  it('waddles in and hops away, unless motion is reduced', async () => {
    const finished = Promise.resolve()
    const animate = vi.fn(() => ({ finished }))
    ;(HTMLElement.prototype as unknown as { animate: typeof animate }).animate = animate
    media([])
    mount()
    tick(1_000)
    expect(animate).toHaveBeenCalledTimes(1)
    fireEvent.click(duck()!)
    // A second click while hopping plays nothing more.
    fireEvent.click(duck()!)
    expect(FakeAudio.started).toHaveLength(1)
    expect(animate).toHaveBeenCalledTimes(2)
    expect(duck()).not.toBeNull()
    await act(() => finished)
    expect(duck()).toBeNull()

    media(['(prefers-reduced-motion: reduce)'])
    tick(60_000)
    expect(animate).toHaveBeenCalledTimes(2)
    fireEvent.click(duck()!)
    expect(animate).toHaveBeenCalledTimes(2)
    expect(duck()).toBeNull()
  })

  it('is outlined with its theme token, which forced colours make a system colour', () => {
    mount()
    tick(1_000)
    expect(duck()!.querySelector('g')).toHaveAttribute('stroke', 'var(--duck-outline)')
    expect(readFileSync('src/forced-colors.css', 'utf8')).toMatch(/\.duck-icon \{[^}]*--duck-outline: ButtonText;/)
  })

  it('does nothing without a main area, and stops when unmounted', () => {
    const { unmount } = render(<Duck timing={TIMING} />)
    tick(1_000)
    expect(duck()).toBeNull()
    unmount()
    const page = mount()
    tick(1_000)
    expect(duck()).not.toBeNull()
    page.unmount()
    tick(3_600_000)
    expect(duck()).toBeNull()
  })

  it('uses the normal two-minute wait without overrides', () => {
    mount(<Duck />)
    tick(119_999)
    expect(duck()).toBeNull()
    tick(1)
    expect(duck()).not.toBeNull()
  })
})

describe('loading the duck', () => {
  it('stays away in tests unless the hook forces it', async () => {
    mount(<DuckHost />)
    tick(3_600_000)
    expect(duck()).toBeNull()
  })

  it('loads after the page is idle when forced', async () => {
    window.__ferrospotDuck = { force: true, timing: TIMING }
    mount(<DuckHost />)
    tick(2_000)
    await act(() => vi.dynamicImportSettled())
    tick(1_000)
    expect(duck()).not.toBeNull()
  })

  it('waits for requestIdleCallback where there is one', async () => {
    let idle: (() => void) | undefined
    const cancel = vi.fn()
    vi.stubGlobal('requestIdleCallback', (fn: () => void) => ((idle = fn), 7))
    vi.stubGlobal('cancelIdleCallback', cancel)
    window.__ferrospotDuck = { force: true, timing: TIMING }
    const { unmount } = mount(<DuckHost />)
    tick(60_000)
    expect(duck()).toBeNull()
    act(() => idle!())
    await act(() => vi.dynamicImportSettled())
    tick(1_000)
    expect(duck()).not.toBeNull()
    unmount()
    // Waiting for idle again, then unmounted: the wait is cancelled.
    window.__ferrospotDuck = { force: true }
    mount(<DuckHost />).unmount()
    expect(cancel).toHaveBeenCalledWith(7)
  })
})

describe('Show the duck', () => {
  it('is a Display setting, on by default, reset with the rest', () => {
    render(<DisplaySettings />)
    const box = screen.getByRole('checkbox', { name: 'Show the duck' })
    expect(box).toBeChecked()
    expect(box).toHaveAccessibleDescription(/rubber-duck antenna/)
    fireEvent.click(box)
    expect(window.localStorage.getItem(DUCK_KEY)).toBe('off')
    expect(box).not.toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: 'Reset to defaults' }))
    expect(box).toBeChecked()
    expect(window.localStorage.getItem(DUCK_KEY)).toBeNull()
  })

  it('is 48 px on a phone-wide window (#369)', () => {
    vi.stubGlobal('innerWidth', 393)
    mount()
    tick(1_000)
    expect(duck()!.style.width).toBe('48px')
  })
})
