// First start (#109, docs/ux.md "First start"): while the hotspot has no
// config, the dashboard says so above the cards, with what to do next.
// Someone signed in gets the way to set it up; an anonymous viewer (decision
// 53) is told it isn't set up yet, without an action they can't use.
import { useAuth } from '../auth/session.ts'
import { feedSlice, useFeedSlice } from '../connection.ts'
import Icon from '../icons.tsx'
import Link from '../Link.tsx'
import { useConfigStatus } from '../queries.ts'
import StatusChip from '../tiles/StatusChip.tsx'
import Tile from '../tiles/Tile.tsx'
import { FIRST_START_TEXT, QUICK_START_URL, SETUP_PATH } from './firstStartText.ts'

const T = FIRST_START_TEXT

const STATION = feedSlice('station')

function Card({ children }: { children: React.ReactNode }) {
  return (
    <Tile
      id="first-start"
      title={T.title}
      className="first-start"
      testId="first-start"
      actions={<StatusChip tone="warn" text={T.chip} />}
    >
      {children}
    </Tile>
  )
}

function OwnerFirstStart() {
  const config = useConfigStatus()
  if (config.state !== 'ok' || config.data.present) return null
  return (
    <Card>
      <p>{T.owner}</p>
      <p>
        <Link to={SETUP_PATH} className="button first-start-link">
          <Icon name="settings" />
          {T.setupLink}
        </Link>
      </p>
      <p className="detail">{T.meanwhile}</p>
      <p className="detail">
        <a href={QUICK_START_URL} target="_blank" rel="noreferrer">
          {T.quickStartLink}
          <span className="visually-hidden"> {T.newTab}</span>
        </a>
      </p>
    </Card>
  )
}

function ViewerFirstStart() {
  const { snapshot } = useFeedSlice(STATION)
  // Before the first snapshot nothing is known; with one, no station
  // settings means no valid config applied.
  if (!snapshot || snapshot.station) return null
  return (
    <Card>
      <p>{T.viewer}</p>
    </Card>
  )
}

/** The first-start card, or nothing once the hotspot has a config. */
export default function FirstStart() {
  const { status } = useAuth()
  if (status === 'signed-in') return <OwnerFirstStart />
  if (status === 'viewer') return <ViewerFirstStart />
  return null
}
