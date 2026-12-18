// Building blocks of the demo prototypes (docs/ux.md, "Prototypes and
// requirements discovery"). Only in `vite build --mode demo`.
import { useId, useState, type ReactNode } from 'react'
import Icon from '../../icons.tsx'
import { DEMO_MARKER } from '../install.ts'
import type { Field } from './hooks.tsx'

/** The visible "Prototype" marker every prototype page carries. */
export function ProtoFlag({ children }: { children?: ReactNode }) {
  return (
    <p className="proto-flag" data-marker={DEMO_MARKER}>
      <span className="proto-tag">Prototype</span>
      <span>{children ?? 'A clickable mock on simulated data. Nothing is saved.'}</span>
    </p>
  )
}

function Secret({ id, value }: { id: string; value: string }) {
  const [shown, setShown] = useState(false)
  return (
    <span className="proto-secret">
      <input id={id} type={shown ? 'text' : 'password'} defaultValue={value} autoComplete="off" />
      <button type="button" className="icon-button" aria-pressed={shown} aria-label={shown ? 'Hide' : 'Show'} onClick={() => setShown(!shown)}>
        <Icon name={shown ? 'hide' : 'show'} />
      </button>
    </span>
  )
}

/** One labelled form control from a field description (uncontrolled: mock data). */
export function FieldRow({ field }: { field: Field }) {
  const id = useId()
  let control: ReactNode
  switch (field.kind) {
    case 'secret':
      control = <Secret id={id} value={field.value} />
      break
    case 'select':
      control = (
        <select id={id} defaultValue={field.value}>
          {field.options.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      )
      break
    case 'toggle':
      control = <input id={id} type="checkbox" role="switch" className="switch" defaultChecked={field.value} />
      break
    case 'textarea':
      control = <textarea id={id} defaultValue={field.value} rows={14} spellCheck={false} className="mono" />
      break
    default:
      control = (
        <span className="proto-input">
          <input
            id={id}
            type="text"
            inputMode={field.kind === 'number' ? 'decimal' : undefined}
            defaultValue={field.value}
            className={field.mono ? 'mono' : undefined}
          />
          {field.unit && <span className="proto-unit">{field.unit}</span>}
        </span>
      )
  }
  return (
    <div className="proto-field" data-kind={field.kind}>
      <label htmlFor={id}>
        {field.kind === 'toggle' && field.mode ? (
          <span className="mode-tag" data-mode={field.mode}>
            {field.label}
          </span>
        ) : (
          field.label
        )}
      </label>
      {control}
      {field.hint && <span className="detail">{field.hint}</span>}
    </div>
  )
}

