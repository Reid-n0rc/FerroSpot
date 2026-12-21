import { afterEach, describe, expect, it, vi } from 'vitest'
import { appPath, BASE, readBase, withBase } from './base.ts'
import { rootPathsInIndex } from '../vite.config.ts'

/** A document whose head names `content` as the base. */
function docWith(content: string | null): Document {
  const doc = document.implementation.createHTMLDocument('x')
  if (content !== null) {
    const meta = doc.createElement('meta')
    meta.name = 'ferrospot-base'
    meta.content = content
    doc.head.append(meta)
  }
  return doc
}

/** Put the server's meta in this page and load `module` afresh, so its
 * `BASE` is read again. */
async function under<T>(base: string, module: () => Promise<T>): Promise<T> {
  const meta = document.createElement('meta')
  meta.name = 'ferrospot-base'
  meta.content = base
  document.head.append(meta)
  vi.resetModules()
  try {
    return await module()
  } finally {
    meta.remove()
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  vi.resetModules()
  window.history.replaceState(null, '', '/')
})

describe('the base path', () => {
  it('is the root without a meta, as at the root and in tests', () => {
    expect(BASE).toBe('/')
    expect(readBase(docWith(null))).toBe('/')
  })

  it('is what the server names', () => {
    expect(readBase(docWith('/ferrospot/'))).toBe('/ferrospot/')
    expect(readBase(docWith('/radio/hotspot-1/'))).toBe('/radio/hotspot-1/')
    expect(readBase(docWith('/a.b/...x/'))).toBe('/a.b/...x/')
  })

  it('falls back to the root for a malformed one', () => {
    for (const bad of ['', 'ferrospot/', '/ferrospot', '//evil.example/', 'https://evil.example/', '/a b/', '/a/../', '/./', '/../']) {
      expect(readBase(docWith(bad)), bad).toBe('/')
    }
  })

  it('puts root paths under it and takes it off again', () => {
    expect(withBase('/api/v1/status')).toBe('/api/v1/status')
    expect(withBase('/api/v1/status', '/ferrospot/')).toBe('/ferrospot/api/v1/status')
    expect(withBase('/', '/ferrospot/')).toBe('/ferrospot/')
    expect(withBase('relative', '/ferrospot/')).toBe('relative')
    expect(appPath('/activity')).toBe('/activity')
    expect(appPath('/ferrospot/activity', '/ferrospot/')).toBe('/activity')
    expect(appPath('/ferrospot/', '/ferrospot/')).toBe('/')
    expect(appPath('/elsewhere', '/ferrospot/')).toBe('/elsewhere')
  })
})

describe('under a base path', () => {
  it('fetches the API under it', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ status: 'ok', version: '1' })))
    vi.stubGlobal('fetch', fetchMock)
    const api = await under('/ferrospot/', () => import('./api.ts'))
    await api.getHealth()
    expect(fetchMock).toHaveBeenCalledWith('/ferrospot/api/v1/health', expect.anything())
  })

  it('lists and changes links under it', async () => {
    const urls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        urls.push(url)
        return new Response(JSON.stringify({ ok: true, sent: [] }), { headers: { 'Content-Type': 'application/json' } })
      }),
    )
    const links = await under('/ferrospot/', () => import('./links/api.ts'))
    await links.getLinks().catch(() => undefined)
    await links.postLink('YSF', { action: 'unlink' })
    expect(urls).toEqual(['/ferrospot/api/v1/links', '/ferrospot/api/v1/links/YSF'])
  })

  it('saves the dashboard layout under it', async () => {
    const urls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        urls.push(`${init?.method ?? 'GET'} ${url}`)
        return init?.method === 'PUT' ? new Response(null, { status: 204 }) : new Response('null')
      }),
    )
    const { session, sync, layout } = await under('/ferrospot/', async () => ({
      session: await import('./auth/session.ts'),
      sync: await import('./dashboard/layoutSync.ts'),
      layout: await import('./dashboard/layout.ts'),
    }))
    session.resetAuth({ status: 'signed-in', user: { username: 'admin', role: 'admin' }, csrf: 'tok' })
    try {
      await sync.startLayoutSync('user:admin')
      window.localStorage.setItem(layout.layoutKey('desktop'), JSON.stringify({ order: ['health'], hidden: [] }))
      sync.layoutChanged()
      await sync.flushLayout()
      expect(urls).toContain('GET /ferrospot/api/v1/me/layout')
      expect(urls).toContain('PUT /ferrospot/api/v1/me/layout')
      expect(urls.every((u) => u.split(' ')[1]!.startsWith('/ferrospot/'))).toBe(true)
    } finally {
      sync.resetLayoutSync()
      session.resetAuth()
      window.localStorage.clear()
    }
  })

  it('opens the live stream under it', async () => {
    const urls: string[] = []
    vi.stubGlobal(
      'EventSource',
      class {
        constructor(url: string) {
          urls.push(url)
        }
        addEventListener() {}
        close() {}
      },
    )
    const stream = await under('/ferrospot/', () => import('./stream.ts'))
    const control = stream.openStatusStream('/api/v1/stream', { snapshot: vi.fn(), unreadable: vi.fn(), state: vi.fn() })
    control.close()
    expect(urls).toEqual(['/ferrospot/api/v1/stream'])
  })

  it('opens the log stream under it', async () => {
    const urls: string[] = []
    vi.stubGlobal(
      'EventSource',
      class {
        constructor(url: string) {
          urls.push(url)
        }
        addEventListener() {}
        close() {}
      },
    )
    const logs = await under('/ferrospot/', () => import('./logs/stream.ts'))
    logs.openLogStream({ history: vi.fn(), line: vi.fn(), state: vi.fn() }).close()
    expect(urls).toEqual([`/ferrospot${logs.LOG_STREAM_URL}`])
  })

  it('routes on the path without it and navigates under it', async () => {
    const location = await under('/ferrospot/', () => import('./location.ts'))
    window.history.replaceState(null, '', '/ferrospot/activity?call=N0CALL')
    expect(location.currentPath()).toBe('/activity')
    location.navigate('/settings')
    expect(window.location.pathname).toBe('/ferrospot/settings')
    // The page already shown: nothing.
    const push = vi.spyOn(window.history, 'pushState')
    location.navigate('/settings')
    expect(push).not.toHaveBeenCalled()
    location.replace('/login?next=%2Fsettings')
    expect(window.location.pathname + window.location.search).toBe('/ferrospot/login?next=%2Fsettings')
  })

  it('links and brand files point under it', async () => {
    const brand = await under('/ferrospot/', () => import('./brand.ts'))
    expect(brand.lockupUrl('tagline', false)).toBe('/ferrospot/brand/ferrospot-lockup-tagline.svg')
  })
})

describe('the build', () => {
  it('keeps root paths in index.html, as with base "/"', () => {
    const plugin = rootPathsInIndex()
    const transform = plugin.transformIndexHtml as { handler: (html: string) => string }
    const html =
      '<link rel="icon" href="./favicon.svg" /><script src="./theme-init.js"></script>' +
      '<script type="module" crossorigin src="./assets/index-x.js"></script><a href="./x">./y</a>'
    expect(transform.handler(html)).toBe(
      '<link rel="icon" href="/favicon.svg" /><script src="/theme-init.js"></script>' +
        '<script type="module" crossorigin src="/assets/index-x.js"></script><a href="/x">./y</a>',
    )
  })
})
