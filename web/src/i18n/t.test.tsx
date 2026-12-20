import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { t, type MessageKey } from './index.ts'
import { setLocale } from './locale.ts'
import { tRich } from './rich.tsx'

afterEach(() => setLocale('en'))

describe('t()', () => {
  it('renders the English with parameters and plurals', () => {
    expect(t('auth.signIn.title')).toBe('Sign in')
    expect(t('status.problems', { count: 1 })).toBe('1 problem')
    expect(t('status.problems', { count: 2 })).toBe('2 problems')
    expect(t('status.ysfLinked', { reflector: 'US-KCWide' })).toBe('Linked to US-KCWide')
  })

  it('uses the active catalogue with its plural rules: Polish', () => {
    setLocale('pl', { 'status.problems': '{count, plural, one {# problem} few {# problemy} many {# problemów} other {# problemu}}' })
    expect([1, 3, 5, 22].map((count) => t('status.problems', { count }))).toEqual(['1 problem', '3 problemy', '5 problemów', '22 problemy'])
  })

  it('uses the active catalogue with its plural rules: Arabic', () => {
    setLocale('ar-EG', {
      'status.problems': '{count, plural, zero {لا مشاكل} one {مشكلة واحدة} two {مشكلتان} few {# مشاكل} many {# مشكلة} other {# مشكلة}}',
    })
    expect(t('status.problems', { count: 0 })).toBe('لا مشاكل')
    expect(t('status.problems', { count: 2 })).toBe('مشكلتان')
    // Arabic-Indic digits, as Egyptian Arabic writes them.
    expect(t('status.problems', { count: 3 })).toBe('٣ مشاكل')
  })

  it('falls back to the English per key, never the key', () => {
    setLocale('pl', { 'auth.signIn.title': 'Zaloguj się' })
    expect(t('auth.signIn.title')).toBe('Zaloguj się')
    expect(t('auth.setup.title')).toBe('Create the admin account')
    // English plural rules for the English text, even under Polish.
    expect(t('status.problems', { count: 5 })).toBe('5 problems')
  })

  it('shows the English for an untranslated (empty or blank) message', () => {
    setLocale('de', { 'auth.signIn.title': '', 'auth.setup.title': '  \n', 'status.problems': '' })
    expect(t('auth.signIn.title')).toBe('Sign in')
    expect(t('auth.setup.title')).toBe('Create the admin account')
    expect(t('status.problems', { count: 2 })).toBe('2 problems')
  })

  it('shows the English for a broken translation', () => {
    setLocale('pl', { 'status.problems': '{count, plural, one {# problem}' })
    expect(t('status.problems', { count: 2 })).toBe('2 problems')
  })

  it('returns nothing for a key not in the catalogue at all', () => {
    expect(t('no.such.key' as MessageKey)).toBe('')
  })

  it('types keys and parameters', () => {
    // @ts-expect-error an unknown key fails typecheck
    t('no.such.key')
    // @ts-expect-error a missing parameter fails typecheck
    t('status.problems')
    // @ts-expect-error a wrong parameter name fails typecheck
    t('status.problems', { n: 1 })
    // @ts-expect-error a plural needs a number
    t('status.problems', { count: 'two' })
    // @ts-expect-error a message without parameters takes none
    t('auth.signIn.title', { x: 1 })
    expect(true).toBe(true)
  })
})

describe('tRich()', () => {
  it('puts elements where the message has them', () => {
    render(<p data-testid="p">{tRich('auth.signIn.forgotHelp', { file: <code>/data/x.json</code> })}</p>)
    expect(screen.getByTestId('p').textContent).toBe(
      'Stop the container, delete /data/x.json in its data volume and start it again: the hotspot prints a new setup code to its log and asks for a new admin account. Your settings stay as they are.',
    )
    expect(screen.getByText('/data/x.json').tagName).toBe('CODE')
  })

  it('follows a translation that moves the element, and passes text through', () => {
    setLocale('pl', { 'auth.signIn.forgotHelp': '{file}: usuń go.' })
    render(<p data-testid="p">{tRich('auth.signIn.forgotHelp', { file: <code>a.json</code> })}</p>)
    expect(screen.getByTestId('p').innerHTML).toBe('<code>a.json</code>: usuń go.')
    expect(tRich('auth.signIn.forgotHelp', { file: 'plain' }).length).toBe(1)
  })
})
