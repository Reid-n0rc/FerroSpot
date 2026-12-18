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
      <span className="callsign" translate="no">
        {callsign}
      </span>
      {id !== undefined && callsign !== String(id) && <span className="detail"> {id}</span>}
    </>
  )
}

export default memo(Callsign)
