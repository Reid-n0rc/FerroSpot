import { describe, expect, it } from 'vitest'
import {
  documentTitle,
  isPlainLeftClick,
  matchRoute,
  NAV_ROUTES,
  normalisePath,
  ROUTES,
} from './routes.ts'

const click = {
  button: 0,
  metaKey: false,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  defaultPrevented: false,
}

describe('routes', () => {
  it('has the seven pages from the handoff IA', () => {
    expect(ROUTES.map((r) => r.path)).toEqual([
      '/',
      '/activity',
      '/links',
      '/config',
      '/profiles',
      '/system',
      '/simple',
    ])
  })

  it('lists every page but the kiosk view in the nav', () => {
    expect(NAV_ROUTES.map((r) => r.id)).toEqual([
      'dashboard',
      'activity',
      'links',
      'config',
      'profiles',
      'system',
    ])
  })

  it('drops trailing slashes', () => {
    expect(normalisePath('/')).toBe('/')
    expect(normalisePath('')).toBe('/')
    expect(normalisePath('//')).toBe('/')
    expect(normalisePath('/config/')).toBe('/config')
    expect(normalisePath('/config//')).toBe('/config')
  })

  it('matches every route, with or without a trailing slash', () => {
    for (const r of ROUTES) {
      expect(matchRoute(r.path)).toBe(r)
      expect(matchRoute(`${r.path}/`)).toBe(r)
    }
  })

  it('matches nothing for unknown, nested or differently cased paths', () => {
    for (const p of ['/nope', '/config/extra', '/Config', '/index.html', '/api']) {
      expect(matchRoute(p), p).toBeUndefined()
    }
  })

  it('titles pages, the dashboard and the not-found page', () => {
    const dashboard = matchRoute('/')
    const config = matchRoute('/config')
    expect(documentTitle(dashboard)).toBe('FerroSpot')
    expect(documentTitle(config)).toBe('Configuration · FerroSpot')
    expect(documentTitle(undefined)).toBe('Page not found · FerroSpot')
    expect(documentTitle(dashboard, 'N0CALL')).toBe('N0CALL · FerroSpot')
    expect(documentTitle(config, 'N0CALL')).toBe('Configuration · N0CALL · FerroSpot')
  })

  it('routes only plain primary-button clicks', () => {
    expect(isPlainLeftClick(click)).toBe(true)
    expect(isPlainLeftClick({ ...click, button: 1 })).toBe(false)
    expect(isPlainLeftClick({ ...click, metaKey: true })).toBe(false)
    expect(isPlainLeftClick({ ...click, ctrlKey: true })).toBe(false)
    expect(isPlainLeftClick({ ...click, shiftKey: true })).toBe(false)
    expect(isPlainLeftClick({ ...click, altKey: true })).toBe(false)
    expect(isPlainLeftClick({ ...click, defaultPrevented: true })).toBe(false)
  })
})
