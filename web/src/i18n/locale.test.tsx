import { act, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clock, seconds } from '../format.ts'
import { direction, getLocale, initLocale, pickLocale, setLocale, useLocale } from './locale.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  setLocale('en')
})

describe('locale', () => {
  it('picks the first browser language with a catalogue, keeping its region, else English', () => {
    expect(pickLocale(['de-DE', 'en-GB', 'en'])).toBe('en-GB')
    expect(pickLocale(['de-DE', 'fr'])).toBe('en')
    expect(pickLocale(['pl-PL'], ['en', 'pl'])).toBe('pl-PL')
    expect(pickLocale(['not a tag', 'EN-us'])).toBe('en-US')
    expect(pickLocale([])).toBe('en')
  })

  it('knows right-to-left scripts', () => {
    expect(['ar', 'ar-EG', 'he', 'fa-IR', 'ur'].map(direction)).toEqual(['rtl', 'rtl', 'rtl', 'rtl', 'rtl'])
    expect(['en', 'pl', 'arn', 'hu'].map(direction)).toEqual(['ltr', 'ltr', 'ltr', 'ltr'])
  })

  it('sets <html lang dir>', () => {
    setLocale('ar')
    expect(document.documentElement.lang).toBe('ar')
    expect(document.documentElement.dir).toBe('rtl')
    setLocale('en-GB')
    expect(document.documentElement.lang).toBe('en-GB')
    expect(document.documentElement.dir).toBe('ltr')
  })

  it('starts from the browser languages, or the single language where the list is missing', () => {
    vi.stubGlobal('navigator', { languages: ['fr-FR', 'en-AU'], language: 'fr-FR' })
    initLocale()
    expect(getLocale()).toBe('en-AU')
    vi.stubGlobal('navigator', { language: 'en-NZ' })
    initLocale()
    expect(getLocale()).toBe('en-NZ')
  })

  it('re-renders subscribers on a change', () => {
    function Show() {
      return <span data-testid="l">{useLocale()}</span>
    }
    const { unmount } = render(<Show />)
    expect(screen.getByTestId('l')).toHaveTextContent('en')
    act(() => setLocale('en-GB'))
    expect(screen.getByTestId('l')).toHaveTextContent('en-GB')
    unmount()
  })

  it('drives format.ts: numbers and clocks follow the active locale', () => {
    expect(seconds(4.25)).toBe('4.3 s')
    setLocale('pl')
    expect(seconds(4.25)).toBe('4,3 s')
    setLocale('ar-EG')
    expect(clock('2026-12-16T16:40:05Z')).toMatch(/^[٠-٩]{2}:[٠-٩]{2}:[٠-٩]{2}$/)
  })
})
