// The generic drop-down for a number picked by name (`control: 'choice'`)
// and a variant switch that keeps a setting per variant (`perVariant`),
// for Settings → Screen (#348), drawn from the real schema.
import { fireEvent, render, screen, within } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import schemaJson from '../fixtures/config-schema.json'
import { Field } from './Fields.tsx'
import type { FieldSpec } from './pages.ts'
import type { Schema } from './schema.ts'
import { editor, resetEditor } from './store.ts'
import type { Doc } from './toml.ts'

const schema = schemaJson as unknown as Schema

// Words of an existing page stand in for the Screen page's own (#348).
const MODEL: FieldSpec = {
  path: 'display.oled_type',
  label: 'settings.radio.modem',
  control: 'choice',
  options: { 3: 'settings.radio.itu1', 6: 'settings.radio.itu2' },
}
const TYPE: FieldSpec = { path: 'display.type', label: 'settings.radio.region', perVariant: ['brightness'] }

function Live({ spec }: { spec: FieldSpec }) {
  const e = useSyncExternalStore(editor.subscribe, editor.get)
  return <Field spec={spec} path={spec.path.split('.')} editor={e} errors={new Map()} />
}

function show(spec: FieldSpec, saved: Doc) {
  vi.useFakeTimers()
  editor.set({ ...editor.get(), load: 'ready', schema, saved, draft: saved })
  render(<Live spec={spec} />)
}

afterEach(() => {
  resetEditor()
  vi.useRealTimers()
})

describe('a number picked by name', () => {
  it('shows the words, stores the number and says what it was in words', () => {
    show(MODEL, { display: { type: 'oled', oled_type: 3 } })
    const select = screen.getByRole('combobox')
    expect(within(select).getAllByRole('option').map((o) => o.textContent)).toEqual(['Region 1: Europe, Africa, the Middle East, northern Asia', 'Region 2: the Americas'])
    expect(select).toHaveValue('3')
    fireEvent.change(select, { target: { value: '6' } })
    expect(editor.get().draft).toEqual({ display: { type: 'oled', oled_type: 6 } })
    expect(screen.getByText('Changed, was Region 1: Europe, Africa, the Middle East, northern Asia')).toBeInTheDocument()
    expect(screen.getByText('Default: Region 1: Europe, Africa, the Middle East, northern Asia')).toBeInTheDocument()
  })

  it('shows Not set for a number without words, and the default when left out', () => {
    show(MODEL, { display: { type: 'oled', oled_type: 4 } })
    const select = screen.getByRole('combobox')
    expect(select).toHaveDisplayValue('Not set')
    fireEvent.change(select, { target: { value: '' } })
    expect(editor.get().draft).toEqual({ display: { type: 'oled' } })
    expect(select).toHaveValue('3')
  })
})

describe('a variant switch', () => {
  it('keeps a per-variant setting only for its own variant, and starts a missing table on its default', () => {
    show(TYPE, {})
    const select = screen.getByRole('combobox')
    expect(select).toHaveValue('none')
    expect(screen.queryByText(/^Default:/)).not.toBeInTheDocument()
    fireEvent.change(select, { target: { value: 'oled' } })
    editor.set({ ...editor.get(), draft: { display: { ...(editor.get().draft.display as Doc), brightness: 200 } } })
    fireEvent.change(select, { target: { value: 'nextion' } })
    expect(editor.get().draft.display).toMatchObject({ type: 'nextion', brightness: 50 })
  })
})
