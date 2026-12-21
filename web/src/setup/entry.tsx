// How the dashboard leads to the first-run setup (#127, Cygnet's idea 4):
// with no config, or one with mistakes, someone signed in is sent to
// `/setup` once per browser tab, never in a loop (Back returns to the
// dashboard, which then stays). An anonymous viewer can't set anything up,
// so they get a "Setup needed" line instead (decision 53).
import { useEffect } from 'react'
import { useAuth } from '../auth/session.ts'
import { feedSlice, useFeedSlice } from '../connection.ts'
import { t } from '../i18n/index.ts'
import { navigate } from '../location.ts'
import { useConfigStatus } from '../queries.ts'
import ToneIcon from '../ToneIcon.tsx'
import { sentBefore, SETUP_PATH } from './redirect.ts'

function SendToSetup() {
  const config = useConfigStatus()
  const needed = config.state === 'ok' && (!config.data.present || !config.data.valid)
  useEffect(() => {
    if (needed && !sentBefore()) navigate(SETUP_PATH)
  }, [needed])
  return null
}

const STATION = feedSlice('station')

/** The live status has no station facts: no valid config is applied. */
function SetupNeeded() {
  const { snapshot } = useFeedSlice(STATION)
  if (!snapshot || snapshot.station) return null
  return (
    <p className="restart-notice setup-needed" data-testid="setup-needed">
      <ToneIcon tone="warn" />
      <span>
        <strong>{t('setup.needed')}</strong> {t('setup.neededDetail')}
      </span>
    </p>
  )
}

/** On the dashboard: the redirect, or the viewer's line. */
export default function SetupEntry() {
  const status = useAuth().status
  if (status === 'signed-in') return <SendToSetup />
  if (status === 'viewer') return <SetupNeeded />
  return null
}
