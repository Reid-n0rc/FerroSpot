// Public demo (decision 21): the services' log lines (#28), a pure function
// of wall-clock time like the rest of the scenario, so every visitor sees
// the same log and tests can ask for any moment. The lines follow the
// scenario: each call's start and end (MMDVM-Host), the YSF unlink and
// relink (YSFGateway), the modem dropout (MMDVM-Host, DMRGateway,
// FerroSpot) and a listener on the broker now and then (Mosquitto).
import type { LogLevel, LogLine } from '../logs/model.ts'
import { MODEM_DROPOUT, PERIOD_S, SCRIPT, YSF_REFLECTOR } from './scenario.ts'

/** How far back the snapshot's history goes (the server keeps 300 lines per
 * service; the demo's are fewer, so a time window bounds them instead). */
export const HISTORY_MS = 30 * 60_000
/** Lines per service in the snapshot, as the server (`log::LINES_MAX`). */
export const LINES_MAX = 300

interface Scripted {
  /** Seconds into the loop. */
  at: number
  service: string
  level: LogLevel
  message: string
}

const seconds = (s: number) => s.toFixed(1)

/** One loop's lines, by offset. */
function loopLines(loop: number): Scripted[] {
  const out: Scripted[] = []
  for (const c of SCRIPT) {
    const rf = c.source === 'rf'
    if (c.mode === 'DMR') {
      const where = `DMR Slot ${c.slot ?? 2}, received ${rf ? 'RF' : 'network'}`
      out.push({ at: c.at, service: 'mmdvm-host', level: 'info', message: `${where} voice header from ${c.from} to ${c.to}` })
      const end =
        c.end === 'lost'
          ? `DMR Slot ${c.slot ?? 2}, network watchdog has expired, ${seconds(c.dur)} seconds, ${c.loss ?? 0}% packet loss, BER: ${c.ber}%`
          : `${where} end of voice transmission from ${c.from} to ${c.to}, ${seconds(c.dur)} seconds, ` +
            (rf ? `BER: ${c.ber}%, RSSI: ${c.rssi}/${c.rssi}/${c.rssi} dBm` : `${c.loss ?? 0}% packet loss, BER: ${c.ber}%`)
      out.push({ at: c.at + c.dur, service: 'mmdvm-host', level: c.end === 'lost' ? 'warning' : 'info', message: end })
    } else {
      out.push({
        at: c.at,
        service: 'mmdvm-host',
        level: 'info',
        message: `YSF, received ${rf ? 'RF header' : 'network data'} from ${c.from} to DG-ID 0${rf ? '' : ` at ${YSF_REFLECTOR}`}`,
      })
      out.push({
        at: c.at + c.dur,
        service: 'mmdvm-host',
        level: 'info',
        message: `YSF, received ${rf ? 'RF end of transmission' : 'network end of transmission'} from ${c.from} to DG-ID 0, ${seconds(c.dur)} seconds, BER: ${c.ber}%`,
      })
    }
  }
  // MMDVM-Host's modem status, every 30 s: debug, hidden by default.
  for (let at = 15; at < PERIOD_S; at += 30) {
    out.push({ at, service: 'mmdvm-host', level: 'debug', message: 'MMDVM status: space DMR1 10 DMR2 10 YSF 12, TX off' })
  }
  out.push(
    { at: 118, service: 'ysf-gateway', level: 'warning', message: `Lost the link to ${YSF_REFLECTOR}, unlinking` },
    { at: 132, service: 'ysf-gateway', level: 'info', message: `Linked to ${YSF_REFLECTOR}` },
    { at: MODEM_DROPOUT.from, service: 'mmdvm-host', level: 'error', message: 'No reply from the modem for some time, resetting it' },
    { at: MODEM_DROPOUT.from + 1, service: 'dmr-gateway', level: 'warning', message: 'MMDVM, the host has stopped sending, waiting for it' },
    {
      at: MODEM_DROPOUT.from + 1,
      service: 'ferrospot',
      level: 'warning',
      message: 'feed: MMDVM-Host reports a modem problem: No reply from the modem (simulated fault)',
    },
    { at: MODEM_DROPOUT.to, service: 'mmdvm-host', level: 'info', message: 'Opened the MMDVM' },
    { at: MODEM_DROPOUT.to + 0.5, service: 'ferrospot', level: 'info', message: 'feed: the modem answers again' },
  )
  // A dashboard on the network reads the broker every other loop.
  if (loop % 2 === 0) {
    const port = 52_000 + (loop % 400)
    out.push(
      { at: 95, service: 'mosquitto', level: 'info', message: `New connection from 192.168.1.20:${port} on port 1883.` },
      { at: 95.1, service: 'mosquitto', level: 'info', message: `New client connected from 192.168.1.20:${port} as dash-${loop % 97} (p2, c1, k60).` },
    )
  }
  return out
}

/** The lines with times in `(from, to]`, oldest first. */
export function demoLogsBetween(from: number, to: number): LogLine[] {
  const periodMs = PERIOD_S * 1000
  const out: LogLine[] = []
  for (let loop = Math.floor(from / periodMs); loop * periodMs <= to; loop++) {
    const start = loop * periodMs
    for (const l of loopLines(loop)) {
      const t = Math.round(start + l.at * 1000)
      if (t > from && t <= to) out.push({ t, service: l.service, level: l.level, message: l.message })
    }
  }
  return out.sort((a, b) => a.t - b.t)
}

/** The snapshot's `logs` at `now`: the last half hour, at most
 * [`LINES_MAX`] lines per service, oldest first. */
export function demoLogHistory(now: number): LogLine[] {
  const all = demoLogsBetween(now - HISTORY_MS, now)
  const kept = new Map<string, number>()
  const out: LogLine[] = []
  for (let i = all.length - 1; i >= 0; i--) {
    const l = all[i]!
    const n = kept.get(l.service) ?? 0
    if (n >= LINES_MAX) continue
    kept.set(l.service, n + 1)
    out.push(l)
  }
  return out.reverse()
}
