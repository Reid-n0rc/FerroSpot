// How the dashboard leads to the first-run setup (#127, Cygnet's idea 4):
// with no config, or one with mistakes, someone signed in is sent to
// `/setup` once per browser tab, never in a loop (Back returns to the
// dashboard, which then stays). An anonymous viewer can't set anything up
// and is never sent; the first-start card tells them (#109, decision 53).
import { useEffect } from 'react'
import { useAuth } from '../auth/session.ts'
import { navigate } from '../location.ts'
import { useConfigStatus } from '../queries.ts'
import { sentBefore, SETUP_PATH } from './redirect.ts'

function SendToSetup() {
  const config = useConfigStatus()
  const needed = config.state === 'ok' && (!config.data.present || !config.data.valid)
  useEffect(() => {
    if (needed && !sentBefore()) navigate(SETUP_PATH)
  }, [needed])
  return null
}

/** On the dashboard: the redirect, for someone signed in. */
export default function SetupEntry() {
  return useAuth().status === 'signed-in' ? <SendToSetup /> : null
}
