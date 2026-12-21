// The demo's modem probe (#127): the ports a GPIO-hat hotspot with a GPS
// stick and two spare USB ports would list, and what probing each would say,
// as `modem_probe/` answers. The running demo station holds its hat and the
// config gives the GPS stick to gpsd, so probing those is refused, as on a
// hotspot.
import { DEMO_MODEM } from './scenario.ts'

const IN_USE =
  "The station is using this modem right now, so it can't be tested. See its details on the dashboard, or change the modem in Settings."
const ASSIGNED =
  "The settings give this port to the screen or the GPS receiver, so it can't be tested. Choose another port, or change the settings first."
const CHOOSE_PORT = "That isn't a serial port this hotspot has. Choose a port from the list, then try again."
const NO_ANSWER =
  "The modem didn't answer at any of the usual speeds. Check that it is seated on the pins or plugged in, then try again."

export const demoModemPorts = {
  ports: [
    { path: '/dev/serial0', kind: 'uart', alias_of: DEMO_MODEM.port, configured: true, in_use: true },
    { path: DEMO_MODEM.port, kind: 'uart', configured: true, in_use: true },
    // The GPS receiver (demo/gps.ts).
    { path: '/dev/ttyACM0', kind: 'usb', configured: false, in_use: true },
    { path: '/dev/ttyUSB0', kind: 'usb', configured: false, in_use: false },
    { path: '/dev/ttyUSB1', kind: 'usb', configured: false, in_use: false },
  ],
}

/** `POST /api/v1/modem/probe` with `body`: the status and the reply. */
export function demoModemProbe(body?: string): { status: number; reply: unknown } {
  let port: unknown
  try {
    port = (JSON.parse(body ?? '') as { port?: unknown }).port
  } catch {
    port = undefined
  }
  const listed = demoModemPorts.ports.find((p) => p.path === port)
  if (!listed) return { status: 400, reply: { code: 'unknown_port', error: CHOOSE_PORT } }
  if (listed.path === '/dev/ttyACM0') return { status: 409, reply: { code: 'assigned', error: ASSIGNED } }
  if (listed.in_use) return { status: 409, reply: { code: 'in_use', error: IN_USE } }
  if (listed.path === '/dev/ttyUSB1') {
    return {
      status: 200,
      reply: { port: listed.path, outcome: 'no_answer', tried: [115_200, 460_800, 230_400, 57_600, 38_400], message: NO_ANSWER },
    }
  }
  return {
    status: 200,
    reply: {
      port: listed.path,
      outcome: 'found',
      speed: 460_800,
      protocol: 2,
      description: 'MMDVM_HS_Hat-v1.6.1 20231115 14.7456MHz ADF7021 (demo)',
    },
  }
}
