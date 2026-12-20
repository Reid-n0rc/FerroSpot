import { afterEach, describe, expect, it } from 'vitest'
import { DUCK_KEY, duckEnv, duckPref, duckTiming, duckWanted, NOW } from './pref.ts'

afterEach(() => {
  window.localStorage.clear()
  delete window.__ferrospotDuck
})

const env = (search = '', webdriver = false, hook?: Window['__ferrospotDuck']) => ({ search, webdriver, hook })

describe('duck switch', () => {
  it('is on by default and stores only "off"', () => {
    expect(duckPref.get()).toBe(true)
    duckPref.set(false)
    expect(window.localStorage.getItem(DUCK_KEY)).toBe('off')
    duckPref.set(true)
    expect(window.localStorage.getItem(DUCK_KEY)).toBeNull()
  })

  it('follows the setting, then the URL switch', () => {
    expect(duckWanted(true, env())).toBe(true)
    expect(duckWanted(false, env())).toBe(false)
    expect(duckWanted(true, env('?duck=0'))).toBe(false)
    expect(duckWanted(true, env('?duck=off'))).toBe(false)
    expect(duckWanted(false, env('?duck=1'))).toBe(true)
    expect(duckWanted(false, env('?duck=on'))).toBe(true)
    expect(duckWanted(false, env('?duck=now'))).toBe(true)
  })

  it('is off under automation unless forced', () => {
    expect(duckWanted(true, env('?duck=1', true))).toBe(false)
    expect(duckWanted(false, env('', true, { force: true }))).toBe(true)
    expect(duckWanted(false, env('?duck=now', true))).toBe(true)
  })

  it('reads the page: off in unit tests', () => {
    window.__ferrospotDuck = { force: true }
    expect(duckEnv()).toEqual({ search: '', webdriver: true, hook: { force: true } })
  })

  it('takes timing from the hook or ?duck=now', () => {
    expect(duckTiming(env())).toEqual({})
    expect(duckTiming(env('?duck=now'))).toBe(NOW)
    expect(duckTiming(env('?duck=now', false, { timing: { first: 5 } }))).toEqual({ first: 5 })
  })
})
