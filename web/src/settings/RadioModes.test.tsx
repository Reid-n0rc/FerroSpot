// Settings → Modes follows the radio (#724): the page against the demo's
// config API, with the snapshot's capabilities sent on a fake stream.
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resetAuth } from '../auth/session.ts'
import { DEMO_CONFIG, demoConfigResponse, resetDemoConfig, setDemoConfig, setDemoM17Config } from '../demo/config.ts'
import { M17_CAPABILITIES } from '../demo/m17.ts'
import { DEMO_CAPABILITIES, snapshotAt } from '../demo/scenario.ts'
import type { Snapshot } from '../feed.ts'
import Settings from './Settings.tsx'
import { resetEditor } from './store.ts'

class FakeEventSource {
  static last: FakeEventSource | undefined
  readonly listeners = new Map<string, ((ev: Event) => void)[]>()
  readyState = 0
  constructor() {
    FakeEventSource.last = this
  }
  addEventListener(type: string, fn: (ev: Event) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn])
  }
  close() {}
  emit(type: string, data?: unknown) {
    if (type === 'open') this.readyState = 1
    const ev = data === undefined ? new Event(type) : new MessageEvent(type, { data: JSON.stringify(data) })
    act(() => this.listeners.get(type)?.forEach((fn) => fn(ev)))
  }
}

/** The stream's snapshot, with what the radio can run (none: not said). */
function radio(capabilities?: Snapshot['capabilities']) {
  const { capabilities: _demo, ...status } = snapshotAt(0)
  FakeEventSource.last!.emit('open')
  FakeEventSource.last!.emit('snapshot', { status: capabilities ? { ...status, capabilities } : status })
}

const DMR_OFF = DEMO_CONFIG.replace('[dmr]\nenabled = true', '[dmr]\nenabled = false')
const ysfOff = (config: string) => config.replace('[ysf]\nenabled = true', '[ysf]\nenabled = false')
const block = () => screen.queryByRole('region', { name: 'Not on this radio' })
const heading = (name: string) => screen.queryByRole('heading', { level: 2, name })

async function open(capabilities?: Snapshot['capabilities']) {
  const view = render(<Settings page="modes" />)
  await screen.findByRole('heading', { level: 1, name: 'Modes' })
  radio(capabilities)
  await act(() => new Promise((r) => setTimeout(r, 0)))
  return view
}

beforeEach(() => {
  resetDemoConfig()
  resetEditor()
  vi.stubGlobal('EventSource', FakeEventSource)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  resetAuth({ status: 'signed-in', user: { username: 'admin', role: 'admin' }, csrf: 'tok' })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      const body = typeof init?.body === 'string' ? init.body : undefined
      const r = await demoConfigResponse(init?.method ?? 'GET', new URL(input, 'http://localhost'), body, () => 0, init?.signal ?? undefined)
      return r ?? new Promise<Response>(() => {})
    }),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  FakeEventSource.last = undefined
})

describe('Settings → Modes follows the radio', () => {
  it('an MMDVM modem: DMR and YSF, then M17 named once at the foot', async () => {
    await open(DEMO_CAPABILITIES)
    expect(await screen.findByRole('switch', { name: 'DMR on' })).toBeChecked()
    expect(screen.getByRole('switch', { name: 'YSF on' })).toBeChecked()
    const foot = block()!
    expect(foot).toHaveTextContent('M17: only on the SX1255 shield for now.')
    expect(within(foot).queryByRole('link')).toBeNull()
    expect(within(foot).queryByRole('button')).toBeNull()
    // The last thing on the form, after every section.
    expect(foot.compareDocumentPosition(heading('System Fusion (YSF)')!) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy()
    expect(document.body).not.toHaveTextContent(/P25|NXDN|POCSAG/)
  })

  it('the SX1255 shield: no DMR or YSF section and no dead switch, one line says why', async () => {
    setDemoM17Config()
    await open(M17_CAPABILITIES)
    expect(await screen.findByRole('region', { name: 'Not on this radio' })).toHaveTextContent('DMR, YSF and D-Star: the SX1255 shield runs M17 only.')
    expect(heading('DMR')).toBeNull()
    expect(heading('System Fusion (YSF)')).toBeNull()
    expect(screen.queryAllByRole('switch')).toHaveLength(0)
    expect(document.body).not.toHaveTextContent(/P25|NXDN|POCSAG/)
  })

  it('names one mode or two, and the firmware as the modem reports it', async () => {
    const no = { status: 'unsupported_by_modem', radio: 'mmdvm', firmware: 'MMDVM_HS_Hat-v1.4.17 20200101 (demo)', protocol: 2 }
    setDemoConfig(ysfOff(DEMO_CONFIG))
    const view = await open({ ...DEMO_CAPABILITIES, YSF: no })
    const foot = await screen.findByRole('region', { name: 'Not on this radio' })
    expect(foot).toHaveTextContent("YSF: not supported by this modem's firmware (MMDVM_HS_Hat-v1.4.17 20200101 (demo)).")
    expect(within(foot).getByText('MMDVM_HS_Hat-v1.4.17 20200101 (demo)')).toHaveAttribute('translate', 'no')
    expect(foot).toHaveTextContent('M17: only on the SX1255 shield for now.')
    expect(heading('DMR')).not.toBeNull()
    expect(heading('System Fusion (YSF)')).toBeNull()
    view.unmount()
    resetEditor()
    setDemoConfig(ysfOff(DMR_OFF))
    const unnamed = { status: 'unsupported_by_modem', radio: 'mmdvm' }
    await open({ ...DEMO_CAPABILITIES, DMR: unnamed, YSF: unnamed })
    expect(await screen.findByRole('region', { name: 'Not on this radio' })).toHaveTextContent("DMR and YSF: not supported by this modem's firmware.")
  })

  it('a mode that is on but cannot run keeps its switch, with a warning tied to it, and no options', async () => {
    setDemoM17Config(true)
    await open(M17_CAPABILITIES)
    const dmr = await screen.findByRole('switch', { name: 'DMR on' })
    expect(dmr).toBeChecked()
    expect(dmr).toHaveAccessibleDescription(expect.stringContaining("DMR is on, but this radio can't run it. Turn it off."))
    const warning = screen.getByText("DMR is on, but this radio can't run it. Turn it off.")
    expect(warning.closest('.cfg-warn')!.querySelector('svg')).not.toBeNull()
    expect(screen.queryByLabelText('Colour code')).toBeNull()
    expect(block()).toHaveTextContent('DMR, YSF and D-Star: the SX1255 shield runs M17 only.')
    // Turned off in the draft, the section stays until the change is applied.
    fireEvent.click(dmr)
    expect(screen.getByRole('switch', { name: 'DMR on' })).not.toBeChecked()
    expect(screen.queryByText(/this radio can't run it/)).toBeNull()
    expect(screen.queryByLabelText('Colour code')).toBeNull()
    expect(heading('DMR')).not.toBeNull()
  })

  it('not known yet: every section shows with a working switch, and there is no block', async () => {
    setDemoConfig(DMR_OFF)
    await open()
    const dmr = await screen.findByRole('switch', { name: 'DMR on' })
    expect(block()).toBeNull()
    fireEvent.click(dmr)
    expect(dmr).toBeChecked()
    expect(screen.getByLabelText('Colour code')).toBeInTheDocument()
    radio(Object.fromEntries(Object.keys(DEMO_CAPABILITIES).map((m) => [m, { status: 'unknown' }])))
    expect(block()).toBeNull()
    expect(heading('System Fusion (YSF)')).not.toBeNull()
  })

  it('an answer that arrives later takes an untouched section away, but never from under the focus', async () => {
    setDemoConfig(ysfOff(DMR_OFF))
    await open()
    const dmr = await screen.findByRole('switch', { name: 'DMR on' })
    act(() => dmr.focus())
    radio(M17_CAPABILITIES)
    expect(heading('System Fusion (YSF)')).toBeNull()
    expect(screen.getByRole('switch', { name: 'DMR on' })).toHaveFocus()
    act(() => dmr.blur())
    expect(heading('DMR')).toBeNull()
    expect(block()).not.toBeNull()
  })
})
