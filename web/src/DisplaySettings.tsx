// Display settings (#178, docs/ux.md "Display settings"): a sheet behind
// the sliders button next to the theme toggle, with how this browser shows
// things. Everything is kept in localStorage (prefs/), nothing on the
// hotspot. One sheet for the app, opened from the sidebar or the status
// sheet (`openDisplaySettings`), so it never opens on top of another sheet.
import { useCallback, useEffect, useId, type ReactNode } from 'react'
import Icon from './icons.tsx'
import {
  CLOCKS,
  DISPLAY_DEFAULTS,
  KERCHUNKS,
  ROWS,
  UNITS,
  useDisplayPrefs,
  WINDOWS,
  type DisplayPrefs,
} from './prefs/display.ts'
import Sheet from './Sheet.tsx'
import { displaySheet, openDisplaySettings } from './displaySheet.ts'
import { useStore } from './store.ts'
import { themeLabel, useThemePref, type ThemePref } from './theme.ts'

const whole = (v: boolean) => v

/** The button beside the theme toggle. `before` runs first (the status
 * sheet closes itself, so the two sheets don't stack). */
export function DisplaySettingsButton({ before }: { before?: () => void }) {
  return (
    <button
      type="button"
      className="nav-button"
      onClick={() => {
        before?.()
        openDisplaySettings()
      }}
      aria-haspopup="dialog"
      title="Display settings"
      data-testid="display-settings"
    >
      <Icon name="sliders" />
      <span className="nav-label">Display settings</span>
    </button>
  )
}

/** Mounted once by the app: applies the settings that are CSS (the clock
 * column width) and shows the sheet while it is open. */
export function DisplaySettingsHost() {
  const open = useStore(displaySheet, whole)
  const [prefs] = useDisplayPrefs()
  const close = useCallback(() => displaySheet.set(false), [])
  useEffect(() => {
    document.documentElement.dataset.clock = prefs.clock
  }, [prefs.clock])
  return open ? (
    <Sheet title="Display settings" onClose={close} testId="display-sheet">
      <DisplaySettings />
    </Sheet>
  ) : null
}

const THEMES: readonly [ThemePref, string][] = (['system', 'light', 'dark'] as const).map((t) => [t, themeLabel(t)])

/** One choice as a row of radio buttons. */
function Choice<V extends string>({
  legend,
  value,
  options,
  onChange,
  hint,
  testId,
}: {
  legend: string
  value: V
  options: readonly (readonly [V, string, ...unknown[]])[]
  onChange: (v: V) => void
  hint?: ReactNode
  testId: string
}) {
  const name = useId()
  return (
    <fieldset className="setting" data-testid={testId}>
      <legend>{legend}</legend>
      <div className="setting-choices">
        {options.map(([v, label]) => (
          <label key={v} className="choice">
            <input type="radio" name={name} value={v} checked={value === v} onChange={() => onChange(v)} />
            {label}
          </label>
        ))}
      </div>
      {hint && <p className="detail">{hint}</p>}
    </fieldset>
  )
}

/** One choice as a select; values are matched back by their text. */
function Pick<V extends string | number>({
  label,
  value,
  options,
  onChange,
  hint,
  testId,
}: {
  label: string
  value: V
  options: readonly (readonly [V, string, ...unknown[]])[]
  onChange: (v: V) => void
  hint: ReactNode
  testId: string
}) {
  const id = useId()
  return (
    <div className="setting">
      <label htmlFor={id}>{label}</label>
      <select
        id={id}
        value={String(value)}
        aria-describedby={`${id}-hint`}
        data-testid={testId}
        // The options are the select's own, so one always matches.
        onChange={(e) => onChange(options.find(([v]) => String(v) === e.target.value)![0])}
      >
        {options.map(([v, text]) => (
          <option key={String(v)} value={String(v)}>
            {text}
          </option>
        ))}
      </select>
      <p className="detail" id={`${id}-hint`}>
        {hint}
      </p>
    </div>
  )
}

export default function DisplaySettings() {
  const [prefs, update] = useDisplayPrefs()
  const [theme, setTheme] = useThemePref()
  const set =
    <K extends keyof DisplayPrefs>(key: K) =>
    (v: DisplayPrefs[K]) =>
      update({ [key]: v } as Partial<DisplayPrefs>)
  return (
    <form className="display-settings" onSubmit={(e) => e.preventDefault()}>
      <p className="detail">Kept in this browser only; other devices keep their own.</p>
      <Choice legend="Theme" value={theme} options={THEMES} onChange={setTheme} testId="set-theme" />
      <Choice legend="Clock" value={prefs.clock} options={CLOCKS} onChange={set('clock')} testId="set-clock" />
      <Pick
        label="Short key-ups (kerchunks)"
        value={prefs.kerchunkS}
        options={KERCHUNKS}
        onChange={set('kerchunkS')}
        testId="set-kerchunks"
        hint="Hidden from the dashboard's Activity card, and from the Activity page unless you untick it there. The heartbeat bar still counts them, dimmed. Late entries are never hidden."
      />
      <Pick
        label="Calls on the Activity card"
        value={prefs.rows}
        options={ROWS}
        onChange={set('rows')}
        testId="set-rows"
        hint="The Activity page lists the rest."
      />
      <Pick
        label="History window"
        value={prefs.window}
        options={WINDOWS}
        onChange={set('window')}
        testId="set-window"
        hint="How far back the Activity page goes. The station map and messages will use it too."
      />
      <Choice
        legend="Units"
        value={prefs.units}
        options={UNITS}
        onChange={set('units')}
        testId="set-units"
        hint="For distances, on the station map once it lands."
      />
      <p>
        <button
          type="button"
          className="button ghost"
          onClick={() => {
            update(DISPLAY_DEFAULTS)
            setTheme('system')
          }}
          data-testid="reset-display"
        >
          <Icon name="reset" />
          Reset to defaults
        </button>
      </p>
    </form>
  )
}
