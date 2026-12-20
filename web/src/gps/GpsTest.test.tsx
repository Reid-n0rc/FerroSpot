// Settings → GPS's connection test (#284).
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetAuth } from '../auth/session.ts'
import type { Editor } from '../settings/store.ts'
import { decodeProbe } from './api.ts'
import GpsTest from './GpsTest.tsx'

const reply = (body: unknown, status = 200) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

let probe: () => Response | Promise<Response>
let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  probe = () => reply({ ok: true, release: '3.27.5', devices: ['/dev/ttyACM0'], fix: '3d' })
  fetchMock = vi.fn(async () => probe())
  vi.stubGlobal('fetch', fetchMock)
  resetAuth({ status: 'signed-in', user: { username: 'admin', role: 'admin' }, csrf: 'tok' })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const editor = (gps: Record<string, unknown>) => ({ draft: { gps } }) as unknown as Editor
const draw = (gps: Record<string, unknown>) =>
  render(<GpsTest editor={editor(gps)} section={{ fields: [] }} errors={new Map()} />)
const button = () => screen.getByRole('button', { name: 'Test connection' })

describe('GPS connection test', () => {
  it('needs a host', () => {
    draw({ host: '  ' })
    expect(button()).toBeDisabled()
  })

  it('tries the draft host, port and device, and says what gpsd has', async () => {
    draw({ host: ' gpsd.lan ', port: 2948, device: ' /dev/ttyACM0 ' })
    fireEvent.click(button())
    expect(await screen.findByText('gpsd 3.27.5 answers with 1 receiver. Fix: 3D fix.')).toBeInTheDocument()
    const [path, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(path).toBe('/api/v1/gps/test')
    expect(JSON.parse(init.body as string)).toEqual({ host: 'gpsd.lan', port: 2948, device: '/dev/ttyACM0' })
    expect(init.headers).toMatchObject({ 'X-CSRF-Token': 'tok' })
    expect(screen.getByTestId('gps-test-result')).toHaveClass('gps-test-ok')
  })

  it('says when gpsd has no receiver, and each failure', async () => {
    draw({ host: 'gpsd.lan' })
    probe = () => reply({ ok: true, release: '3.27.5', devices: [] })
    fireEvent.click(button())
    expect(await screen.findByText('gpsd 3.27.5 answers, but no GPS receiver is attached to it.')).toBeInTheDocument()
    expect(screen.getByTestId('gps-test-result')).toHaveClass('gps-test-error')
    const port = JSON.parse((fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string).port
    expect(port).toBe(2947)

    for (const [answer, text] of [
      [() => reply({ ok: true, devices: ['/dev/x'] }), 'gpsd answers with 1 receiver.'],
      [() => reply({ ok: false, error: 'unreachable', message: 'gpsd could not be reached.' }), 'gpsd could not be reached.'],
      [() => reply({ ok: false }), "Can't reach gpsd"],
      [
        () => reply({ ok: false, errors: [{ path: 'gps.host', message: 'gps.host is not a host name.' }] }, 422),
        'gps.host is not a host name. Correct it, then try again.',
      ],
      [() => reply({ error: 'Nope.' }, 400), 'Nope. Correct it, then try again.'],
      [() => reply(undefined, 500), /^The hotspot ran into a problem answering\. Open System → Logs/],
      [() => reply('nonsense'), /^The hotspot sent a reply this page could not read\. Reload/],
      [() => Promise.reject(new TypeError('offline')), /^The hotspot did not answer/],
      [() => reply({}, 401), /sign/i],
    ] as const) {
      probe = answer as () => Response
      fireEvent.click(button())
      // The step's place is a link, so the sentence spans elements.
      await waitFor(() => expect(screen.getByTestId('gps-test-result')).toHaveTextContent(text))
    }
  })

  it('links a server fault to the log (#108)', async () => {
    draw({ host: 'gpsd.lan' })
    probe = () => reply(undefined, 500)
    fireEvent.click(button())
    const link = await screen.findByRole('link', { name: 'System → Logs' })
    expect(link).toHaveAttribute('href', '/system/logs')
  })
})

it('decodes the probe, dropping what is not what it says', () => {
  expect(decodeProbe({ ok: false, error: 'closed', devices: [1, 'a'], fix: 'x' })).toEqual({ ok: false, message: 'closed', devices: ['a'] })
  expect(() => decodeProbe([])).toThrow()
})
