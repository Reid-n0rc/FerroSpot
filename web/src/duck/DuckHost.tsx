// Mounts the rusty duck (docs/ux.md "Easter eggs") at the end of <main>.
// Its code is a separate chunk, fetched once the page is idle, so it never
// weighs on the first load. A duck that fails to load or draw is left out
// quietly (safe.ts); it never takes the page down.
import { lazy, Suspense, useEffect, useState } from 'react'
import { usePref } from '../prefs/store.ts'
import { whenIdle } from './idle.ts'
import { duckEnv, duckPref, duckTiming, duckWanted } from './pref.ts'
import DuckBoundary from './DuckBoundary.tsx'
import { safeDuck } from './safe.ts'

const Duck = lazy(safeDuck(() => import('./Duck.tsx')))

export default function DuckHost() {
  const [setting] = usePref(duckPref)
  // The URL switch and the hook count for the page as first loaded, not
  // after in-app navigation drops the query.
  const [env] = useState(duckEnv)
  const on = duckWanted(setting, env)
  const [idle, setIdle] = useState(false)
  useEffect(() => (on && !idle ? whenIdle(() => setIdle(true)) : undefined), [on, idle])
  return on && idle ? (
    <DuckBoundary>
      <Suspense fallback={null}>
        <Duck timing={duckTiming(env)} />
      </Suspense>
    </DuckBoundary>
  ) : null
}
