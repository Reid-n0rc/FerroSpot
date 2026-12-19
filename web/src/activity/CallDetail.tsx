// A call's details, shared by the dashboard's Activity card and the
// Activity page (docs/ux.md: tapping a call opens its detail sheet).
import type { ReactNode } from 'react'
import type { Call } from '../feed.ts'
import { age, callBer, callDuration, callLoss, callMode, callNote, callRssi, callerHint, clock, isActive } from '../format.ts'
import { direction } from '../statusBar.ts'
import { useNow } from '../ticker.ts'
import Callsign from '../tiles/Callsign.tsx'
import ModeTag from '../tiles/ModeTag.tsx'
import StatusChip from '../tiles/StatusChip.tsx'

/** RX or TX, with the live dot. */
export const DirTag = ({ call }: { call: Call }) => (
  <span className="dir-tag" data-dir={direction(call)}>
    <span className="live-dot" aria-hidden="true" />
    {direction(call)}
  </span>
)

/** `live`: the feed is open, so an active call is still on air. */
export default function CallDetail({ call, live }: { call: Call; live: boolean }) {
  const now = useNow()
  const note = callNote(call)
  const active = isActive(call)
  const hint = callerHint(call)
  // Name and location only when the database has them; a DMR caller it
  // doesn't know says why it has no name.
  const caller: [string, ReactNode][] = []
  if (call.name) caller.push(['Name', <bdi key="n">{call.name}</bdi>])
  if (call.location) caller.push(['Location', <bdi key="l">{call.location}</bdi>])
  if (hint) caller.push(['Name', <span key="h" className="detail">{hint}</span>])
  return (
    <>
      <p className="now-meta">
        <DirTag call={call} />
        <ModeTag mode={call.mode} label={callMode(call)} />
        {note && <StatusChip tone="warn" text={note} />}
      </p>
      <dl className="status-list">
        {(
          [
            ['Callsign', <Callsign key="c" callsign={call.from} id={call.from_id} />],
            ...caller,
            ['Target', <span key="t" className="mono">{call.to}</span>],
            ['Source', call.source === 'rf' ? 'RF (heard on the radio)' : 'Network'],
            ['Started', `${clock(call.started)} (${age(call.started, now)})`],
            [
              'Duration',
              active && !live ? 'Was on air when contact was lost' : active ? `On air ${callDuration(call, now)}` : callDuration(call, now),
            ],
            ['BER', callBer(call)],
            ['RSSI', callRssi(call)],
            ['Packet loss', callLoss(call)],
          ] as const
        ).map(([k, v]) => (
          <div className="status-row" key={k}>
            <dt>{k}</dt>
            <dd className="num">{v}</dd>
          </div>
        ))}
      </dl>
      {call.lookup === 'found' && (
        <p className="detail caller-source">
          Callsign data from{' '}
          <a href="https://radioid.net/" target="_blank" rel="noreferrer noopener">
            RadioID.net
          </a>
        </p>
      )}
    </>
  )
}
