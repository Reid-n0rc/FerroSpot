// Demo prototypes (docs/ux.md, "Prototypes and requirements discovery"):
// every page carries the Prototype marker and saves nothing.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Feed } from '../../feed.ts'
import { matchRoute, ROUTES, SETTINGS_PAGES } from '../../routes.ts'
import { setServiceActivity, useServiceActivity } from '../../serviceActivity.ts'
import { STEPS, validCallsign, logLines } from './data.ts'
import Prototype from './index.tsx'

// The shared connection (connection.ts) is replaced by a fixed feed.
const conn = vi.hoisted(() => ({ feed: { stream: 'connecting' } as Feed, lost: false }))
vi.mock('../../connection.ts', () => ({
  useStatusFeed: () => conn.feed,
  useConnectionLost: () => conn.lost,
  retryNow: () => {},
}))

const FEED: Feed = {
  stream: 'open',
  snapshot: {
    connected: true,
    mode: 'idle',
    modem_open: true,
    services: { 'mmdvm-host': new Date().toISOString() },
    last_heard: [
      { mode: 'DMR', source: 'rf', from: 'N0CALL', to: 'TG 91', started: new Date().toISOString(), state: 'start' },
      { mode: 'YSF', source: 'network', from: 'K0DEMO', to: 'DEMO', started: new Date().toISOString(), duration_s: 2, state: 'end' },
    ],
  },
}

function Activity() {
  const a = useServiceActivity()
  return <p data-testid="activity">{a.state === 'restarting' ? a.services.join(',') : a.state}</p>
}

function show(path: string, feed: Feed = FEED) {
  const route = matchRoute(path)
  if (!route) throw new Error(path)
  conn.feed = feed
  return render(
    <>
      <Prototype route={route} />
      <Activity />
    </>,
  )
}

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  act(() => setServiceActivity({ state: 'idle' }))
})

const flag = () => screen.getAllByText('Prototype')[0]

describe('prototype pages', () => {
  it.each(ROUTES.filter((r) => r.prototype).map((r) => r.path))('%s shows the Prototype marker and a heading', (path) => {
    show(path)
    expect(flag()).toBeVisible()
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument()
  })
})

describe('settings prototype', () => {
  it('lists every settings page and drills down', () => {
    show('/settings')
    const list = screen.getByRole('navigation', { name: 'Settings' })
    expect(within(list).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual(
      SETTINGS_PAGES.map((p) => `/settings/${p.page}`),
    )
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Pick a page' })).toBeInTheDocument()
  })

  it.each(['station', 'radio', 'modes', 'networks', 'mqtt', 'hostfiles', 'screen', 'advanced'])(
    '%s: a mock form whose Save saves nothing',
    (page) => {
      show(`/settings/${page}`)
      expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings')
      const current = within(screen.getByRole('navigation', { name: 'Settings' })).getByRole('link', { current: 'page' })
      expect(current.getAttribute('href')).toBe(`/settings/${page}`)
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      expect(screen.getByRole('status')).toHaveTextContent('Saved: demo only, nothing was saved.')
    },
  )

  it('masks credentials until asked', () => {
    show('/settings/networks')
    const pw = screen.getByLabelText('Hotspot password')
    expect(pw).toHaveAttribute('type', 'password')
    // One name that says which field; aria-pressed carries the state.
    const reveal = screen.getByRole('button', { name: 'Show Hotspot password' })
    expect(reveal).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(reveal)
    expect(pw).toHaveAttribute('type', 'text')
    expect(reveal).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(reveal)
    expect(pw).toHaveAttribute('type', 'password')
  })

  it('ties the unit and the hint to their field', () => {
    const described = (el: HTMLElement) =>
      (el.getAttribute('aria-describedby') ?? '')
        .split(' ')
        .map((i) => document.getElementById(i)?.textContent)
        .join(' | ')
    show('/settings/radio')
    expect(described(screen.getByLabelText('RX frequency'))).toBe('MHz')
    expect(described(screen.getByLabelText('TX frequency'))).toBe('MHz | Same as RX for a simplex hotspot.')
    show('/settings/station')
    expect(described(screen.getByLabelText('Callsign'))).toBe('Shown on networks and in the status bar.')
    show('/settings/modes')
    expect(described(screen.getByRole('switch', { name: 'DMR' }))).toBe('Through DMRGateway.')
  })

  it('shows modes as switches with their hue, and the raw TOML', () => {
    show('/settings/modes')
    expect(screen.getByRole('switch', { name: 'DMR' })).toBeChecked()
    expect(screen.getByRole('switch', { name: 'M17' })).not.toBeChecked()
    expect(screen.getByLabelText('Mode hang time')).toHaveValue('20')
  })

  it('shows the TOML and host-file freshness', () => {
    const { unmount } = show('/settings/advanced')
    expect((screen.getByLabelText('ferrospot.toml') as HTMLTextAreaElement).value).toContain('[station]')
    unmount()
    show('/settings/hostfiles')
    expect(screen.getByText('Stale')).toBeInTheDocument()
    expect(screen.getByLabelText('Update every')).toHaveValue('1 day')
  })

  it('shows the screen settings in plain words, with the host preparation', () => {
    show('/settings/screen')
    expect(screen.getByRole('heading', { level: 1, name: 'Screen' })).toBeInTheDocument()
    expect(screen.getByLabelText('Screen type')).toHaveValue('Small OLED (128×64, I2C)')
    expect(screen.getByLabelText('OLED model')).toHaveValue('0.96″ SSD1306')
    expect(screen.getByLabelText('Brightness')).toHaveValue('0')
    expect(screen.getByRole('switch', { name: 'Upside down' })).not.toBeChecked()
    expect(screen.getByRole('switch', { name: 'Logo while idle' })).toBeChecked()
    expect(screen.getByText(/host preparation, step 10/)).toBeInTheDocument()
    // Plain language: the models by size and chip, not MMDVM-Display's type numbers.
    expect([...(screen.getByLabelText('OLED model') as HTMLSelectElement).options].map((o) => o.text)).toEqual(['0.96″ SSD1306', '1.3″ SH1106'])
  })

  it('switches profiles without saving', () => {
    show('/settings/profiles')
    expect(screen.getByText('Active')).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { name: 'Activate' })[0]!)
    expect(screen.getByRole('status')).toHaveTextContent('Switched to Portable: demo only')
  })
})

describe('system prototype', () => {
  it('shows segmented tabs for the sections; the selected one is active', () => {
    show('/system')
    const tabs = within(screen.getByRole('tablist', { name: 'System sections' })).getAllByRole('tab')
    expect(tabs.map((t) => t.textContent)).toEqual(['Services', 'Logs', 'Versions', 'Host files', 'Resources', 'Modem'])
    expect(screen.getByRole('region', { name: 'Services' })).toHaveAttribute('data-active', 'true')
    fireEvent.click(tabs[2]!)
    expect(tabs[2]).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('region', { name: 'Versions' })).toHaveAttribute('data-active', 'true')
    expect(screen.getByRole('region', { name: 'Services' })).not.toHaveAttribute('data-active')
    expect(screen.getByRole('region', { name: 'Resources' })).toHaveTextContent('122 of 512 MiB')
    expect(screen.getByRole('region', { name: 'Host files' })).toHaveTextContent('Stale')
    expect(screen.getByRole('region', { name: 'Modem' })).toHaveTextContent('Open')
  })

  it('shows the run state of each service from the supervisor (#115)', async () => {
    const reply = {
      services: [
        { name: 'mmdvm-host', state: 'running', for_secs: 60 },
        { name: 'dmrgateway', state: 'running', for_secs: 60 },
        { name: 'ysfgateway', state: 'stopped' },
      ],
    }
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify(reply)))))
    show('/system')
    const services = screen.getByRole('region', { name: 'Services' })
    expect(await within(services).findAllByText('Running')).toHaveLength(2)
    expect(within(services).getByText('Stopped')).toBeInTheDocument()
    expect(within(services).getAllByText(/^Up \d+ (s|min)/)).toHaveLength(2)
  })

  it('restarts a service: the status bar slot shows it, then clears', () => {
    vi.useFakeTimers()
    show('/system')
    const services = screen.getByRole('region', { name: 'Services' })
    // Without the supervisor's answer, the feed alone.
    expect(within(services).getByText('Reporting')).toBeInTheDocument()
    expect(within(services).getAllByText('No messages yet')).toHaveLength(2)
    fireEvent.click(within(services).getAllByRole('button', { name: 'Restart' })[1]!)
    expect(screen.getByTestId('activity')).toHaveTextContent('DMRGateway')
    act(() => vi.advanceTimersByTime(3000))
    expect(screen.getByTestId('activity')).toHaveTextContent('idle')
  })

  it('pages the log 20 lines at a time and can pause following', async () => {
    show('/system')
    const log = screen.getByTestId('log')
    expect(log.textContent?.split('\n')).toHaveLength(20)
    expect(log).toHaveTextContent('voice header from N0CALL to TG 91')
    const logs = screen.getByRole('region', { name: 'Logs' })
    expect(within(logs).getByText('Page 1 of 7')).toBeInTheDocument()
    fireEvent.click(within(logs).getByRole('button', { name: 'Older' }))
    expect(within(logs).getByText('Page 2 of 7')).toBeInTheDocument()
    fireEvent.click(within(logs).getByRole('button', { name: 'Newer' }))
    fireEvent.click(within(logs).getByRole('button', { name: 'Following' }))
    await waitFor(() => expect(within(logs).getByRole('button', { name: 'Paused' })).toHaveAttribute('aria-pressed', 'false'))
  })

  it('works before the first snapshot', () => {
    show('/system', { stream: 'connecting' })
    expect(screen.getByRole('region', { name: 'Modem' })).toHaveTextContent('Waiting')
  })

  it('shows a modem problem', () => {
    show('/system', { stream: 'open', snapshot: { ...FEED.snapshot!, modem_open: false, modem_problem: 'No reply' } })
    expect(screen.getByRole('region', { name: 'Modem' })).toHaveTextContent('No reply')
  })

  it('builds log lines from calls, newest first', () => {
    const lines = logLines(FEED.snapshot!.last_heard, Date.now())
    expect(lines[0]).toMatch(/MMDVM-Host {2}DMR RF voice header from N0CALL/)
    expect(lines[1]).toMatch(/YSF network end of voice from K0DEMO/)
    expect(lines).toHaveLength(122)
  })
})

describe('setup prototype', () => {
  it('validates callsigns', () => {
    expect(validCallsign('N0CALL')).toBe(true)
    expect(validCallsign(' k0demo ')).toBe(true)
    expect(validCallsign('NOCALL')).toBe(false)
    expect(validCallsign('N0')).toBe(false)
  })

  it('walks the four steps, checking the callsign, and finishes without saving', () => {
    show('/setup')
    const steps = screen.getAllByRole('listitem')
    expect(steps.map((s) => s.textContent)).toEqual(STEPS.map((s, i) => `${i + 1}${s}`))
    expect(steps[0]).toHaveAttribute('aria-current', 'step')
    expect(screen.queryByRole('button', { name: 'Back' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    const call = screen.getByLabelText('Callsign')
    expect(call).toHaveAttribute('aria-invalid', 'true')
    expect(call).toHaveAccessibleDescription(/Enter a callsign/)
    fireEvent.change(call, { target: { value: 'n0call' } })
    expect(call).toHaveValue('N0CALL')
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByRole('heading', { name: 'Step 2 of 4: Modem' })).toHaveFocus()
    expect(screen.getAllByRole('listitem')[0]).toHaveAttribute('data-done', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByLabelText('Callsign')).toHaveValue('N0CALL')
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByRole('switch', { name: 'DMR' })).toBeChecked()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByRole('heading', { name: 'Step 4 of 4: Review' })).toBeInTheDocument()
    expect(screen.getByText('N0CALL')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Finish setup' }))
    expect(screen.getByRole('status')).toHaveTextContent('Setup finished: demo only, nothing was saved.')
  })
})
