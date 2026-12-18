// Clickable prototypes of screens not built yet, for the public demo only
// (docs/ux.md, decision 21). App.tsx lazy-loads this module when `MODE` is
// `demo`; normal builds keep the placeholder pages and never contain it.
import type { Route } from '../../routes.ts'
import './prototypes.css'
import SettingsPrototype from './Settings.tsx'
import SetupPrototype from './Setup.tsx'
import SystemPrototype from './System.tsx'

export default function Prototype({ route }: { route: Route }) {
  if (route.id === 'system') return <SystemPrototype />
  if (route.id === 'setup') return <SetupPrototype />
  return <SettingsPrototype page={route.id.startsWith('settings-') ? route.id.slice(9) : undefined} />
}
