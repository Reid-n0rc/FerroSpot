import { memo } from 'react'

export interface CallsignProps {
  callsign: string
  /** DMR ID, shown after the callsign unless it is the same text. */
  id?: number
}

/** A callsign in monospace, never machine-translated, with its DMR ID. */
function Callsign({ callsign, id }: CallsignProps) {
  return (
    <>
      {/* Sent by the remote station (DMR talker alias): isolated so BiDi
       * characters cannot reorder the ID next to it; width-bounded in CSS. */}
      <bdi className="callsign" translate="no">
        {callsign}
      </bdi>
      {id !== undefined && callsign !== String(id) && <span className="detail"> {id}</span>}
    </>
  )
}

export default memo(Callsign)
