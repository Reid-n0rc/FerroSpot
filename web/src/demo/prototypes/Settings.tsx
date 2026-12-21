// Settings prototype: a list of pages that drills down (docs/ux.md), each a
// realistic mock form. Callsigns, IDs and passwords are made up.
import Icon from '../../icons.tsx'
import Link from '../../Link.tsx'
import { SETTINGS_PAGES } from '../../routes.ts'
import ModeTag from '../../tiles/ModeTag.tsx'
import StatusChip from '../../tiles/StatusChip.tsx'
import { FieldRow, ProtoFlag } from './common.tsx'
import { FORMS, PROFILES } from './data.ts'
import { useDemoNotice } from './hooks.tsx'
import './prototypes.css'

function Profiles({ notify }: { notify: (what?: string) => void }) {
  return (
    <ul className="proto-list">
      {PROFILES.map((p) => (
        <li key={p.name}>
          <div>
            <strong>{p.name}</strong>
            <span className="detail">{p.detail}</span>
          </div>
          {p.active ? (
            <StatusChip tone="ok" text="Active" />
          ) : (
            <button type="button" className="button" onClick={() => notify(`Switched to ${p.name}`)}>
              Activate
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}

const HOSTFILES = [
  { name: 'DMR IDs', age: 'Updated 2 h ago', tone: 'ok' as const, text: 'Fresh' },
  { name: 'YSF reflectors', age: 'Updated 3 days ago', tone: 'warn' as const, text: 'Stale' },
]

/** A page's mock content, without its heading: the demo's Settings shell
 * draws it in the page's tile for the pages not built yet (#429). */
export function PrototypeBody({ page }: { page: string }) {
  const [notice, notify] = useDemoNotice()
  const form = FORMS[page]
  return (
    <>
      <ProtoFlag />
      {form?.note && <p className="detail">{form.note}</p>}
      {page === 'hostfiles' && (
        <ul className="proto-list">
          {HOSTFILES.map((h) => (
            <li key={h.name}>
              <div>
                <strong>{h.name}</strong>
                <span className="detail">{h.age}</span>
              </div>
              <StatusChip tone={h.tone} text={h.text} />
            </li>
          ))}
        </ul>
      )}
      {page === 'modes' && (
        <p className="detail">
          Each mode keeps its colour everywhere: <ModeTag mode="DMR" /> <ModeTag mode="YSF" /> <ModeTag mode="M17" />
        </p>
      )}
      {page === 'profiles' ? (
        <Profiles notify={notify} />
      ) : (
        <form
          className="proto-form"
          onSubmit={(e) => {
            e.preventDefault()
            notify()
          }}
        >
          {form?.fields.map((f) => <FieldRow key={f.label} field={f} />)}
          <div className="proto-actions">
            <button type="submit" className="button primary">
              Save
            </button>
            <button type="reset" className="button ghost">
              Discard changes
            </button>
          </div>
        </form>
      )}
      {notice}
    </>
  )
}

export default function SettingsPrototype({ page }: { page?: string }) {
  const meta = SETTINGS_PAGES.find((p) => p.page === page)
  return (
    <div className="settings" data-page={meta ? page : undefined}>
      <nav className="settings-list" aria-label="Settings">
        {!meta && (
          <h1 tabIndex={-1} className="settings-title">
            Settings
          </h1>
        )}
        <ul>
          {SETTINGS_PAGES.map((p) => (
            <li key={p.page}>
              <Link to={`/settings/${p.page}`} aria-current={p.page === page ? 'page' : undefined}>
                <span>
                  <strong>{p.title}</strong>
                  <span className="detail">{p.summary}</span>
                </span>
                <Icon name="right" />
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <section className="settings-content" aria-labelledby="settings-h">
        {meta ? (
          <>
            <Link to="/settings" className="back-link">
              <Icon name="left" />
              Settings
            </Link>
            <h1 id="settings-h" tabIndex={-1}>
              {meta.title}
            </h1>
            <p className="page-summary">{meta.summary}</p>
            <PrototypeBody page={meta.page} />
          </>
        ) : (
          <div className="settings-empty">
            <h2 id="settings-h">Pick a page</h2>
            <ProtoFlag />
            <p className="detail">Configuration lives here, out of the way of the live view.</p>
          </div>
        )}
      </section>
    </div>
  )
}
