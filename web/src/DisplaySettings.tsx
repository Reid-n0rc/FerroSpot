// Display settings (#178, docs/ux.md "Display settings"): a sheet behind
// the sliders button next to the theme toggle, with how this browser shows
// things. Everything is kept in localStorage (prefs/), nothing on the
// hotspot. One sheet for the app, opened from the sidebar or the status
// sheet (`openDisplaySettings`), so it never opens on top of another sheet.
// Help on demand (#572, decision 104): five static lines; the background
// is behind (i) toggletips, or inline with Help text *Detailed*.
import { useCallback, useEffect, useId } from 'react'
import { announcePref } from './announce.ts'
import AnnounceSetting from './AnnounceSetting.tsx'
import { CARD_DEFAULTS, cardPref, PROBLEM_CARDS, setAllCollapsed, toggled } from './dashboard/collapse.ts'
import { CARDS } from './dashboard/layout.ts'
import { duckPref } from './duck/pref.ts'
import DuckSetting from './duck/DuckSetting.tsx'
import Icon from './icons.tsx'
import {
  CLOCKS,
  DISPLAY_DEFAULTS,
  HELPS,
  KERCHUNKS,
  LOOKUPS,
  lookupSite,
  ROWS,
  SATELLITES,
  UNITS,
  useDisplayPrefs,
  WINDOWS,
  ZONES,
  type DisplayPrefs,
  type LookupPref,
} from './prefs/display.ts'
import { t } from './i18n/index.ts'
import { languagePref } from './i18n/language.ts'
import { useStationLookup } from './lookupSite.ts'
import LanguageSetting from './i18n/LanguageSetting.tsx'
import { describedBy, useSettingTip } from './settingTip.tsx'
import Sheet from './Sheet.tsx'
import { displaySheet, openDisplaySettings } from './displaySheet.ts'
import { usePref } from './prefs/store.ts'
import { PILL_IDS, PILL_NAMES, resetPills, setPillShown, useHiddenPills } from './statusBarPrefs.ts'
import { useStore } from './store.ts'
import { themeLabel, useThemePref, type ThemePref } from './theme.ts'

const whole = (v: boolean) => v

const satellitesLabel = (v: DisplayPrefs['satellites']) =>
  v === 'shown' ? t('gps.display.shown') : v === 'folded' ? t('gps.display.folded') : t('gps.display.hidden')

/** The lookup choices (#304): first *Station default*, naming where the
 * station's default goes, so a browser that follows it sees what it gets
 * and that picking a site overrides it. */
function useLookupChoices(): readonly (readonly [LookupPref, string])[] {
  const site = lookupSite('station', useStationLookup())
  const name = LOOKUPS.find(([v]) => v === site)![1]
  const station = site === 'off' ? t('display.lookup.stationOff') : t('display.lookup.station', { site: name })
  return [['station', station], ...LOOKUPS]
}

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

/** One choice as a row of radio buttons, with its static `hint` and its
 * background `tip`, if any. */
function Choice<V extends string>({
  legend,
  value,
  options,
  onChange,
  hint,
  tip,
  testId,
}: {
  legend: string
  value: V
  options: readonly (readonly [V, string, ...unknown[]])[]
  onChange: (v: V) => void
  hint?: string
  tip?: string
  testId: string
}) {
  const name = useId()
  const id = useId()
  const help = useSettingTip(legend, tip)
  return (
    <fieldset
      className="setting"
      data-testid={testId}
      // The legend holds the (i), so the group is named by its text alone.
      aria-labelledby={help.button ? `${id}-legend` : undefined}
      aria-describedby={describedBy(hint && `${id}-hint`, help.lineId)}
    >
      <legend>
        {help.button ? (
          <span className="setting-label-row">
            <span id={`${id}-legend`}>{legend}</span>
            {help.button}
          </span>
        ) : (
          legend
        )}
      </legend>
      <div className="setting-choices">
        {options.map(([v, label]) => (
          <label key={v} className="choice">
            <input type="radio" name={name} value={v} checked={value === v} onChange={() => onChange(v)} />
            {label}
          </label>
        ))}
      </div>
      {hint && (
        <p className="detail" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      {help.line}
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
  tip,
  testId,
}: {
  label: string
  value: V
  options: readonly (readonly [V, string, ...unknown[]])[]
  onChange: (v: V) => void
  hint?: string
  tip?: string
  testId: string
}) {
  const id = useId()
  const help = useSettingTip(label, tip)
  const name = <label htmlFor={id}>{label}</label>
  return (
    <div className="setting">
      {help.button ? (
        <span className="setting-label-row">
          {name}
          {help.button}
        </span>
      ) : (
        name
      )}
      <select
        id={id}
        value={String(value)}
        aria-describedby={describedBy(hint && `${id}-hint`, help.lineId)}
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
      {hint && (
        <p className="detail" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      {help.line}
    </div>
  )
}

/** Dashboard cards (#260): fold or open them all, and which open by
 * themselves on a problem. */
function CardSettings() {
  const [cards, setCards] = usePref(cardPref)
  const group = useId()
  const label = t('display.cards.openOnProblems')
  const help = useSettingTip(label, t('display.cards.openOnProblemsTip'))
  return (
    <fieldset className="setting" data-testid="set-cards">
      <legend>Dashboard cards</legend>
      <div className="setting-choices">
        <button type="button" className="button" onClick={() => setAllCollapsed(false)} data-testid="expand-all">
          <Icon name="down" />
          Expand all
        </button>
        <button type="button" className="button" onClick={() => setAllCollapsed(true)} data-testid="collapse-all">
          <Icon name="up" />
          Collapse all
        </button>
      </div>
      <div className="setting-group" role="group" aria-labelledby={group} aria-describedby={help.lineId}>
        <span className="setting-label-row">
          <span id={group}>{label}</span>
          {help.button}
        </span>
        <div className="setting-choices">
          {PROBLEM_CARDS.map((id) => (
            <label key={id} className="choice">
              <input
                type="checkbox"
                checked={cards.openOnProblems.includes(id)}
                onChange={(e) => setCards({ ...cards, openOnProblems: toggled(cards.openOnProblems, id, e.target.checked) })}
                data-testid={`open-on-problems-${id}`}
              />
              {CARDS[id].title}
            </label>
          ))}
        </div>
        {help.line}
      </div>
    </fieldset>
  )
}

/** Status bar pills (#186): each one on or off in this browser. Problems
 * (the Feed pill, the lost-contact banner) always show. */
function StatusBarSettings() {
  const hidden = useHiddenPills()
  const hint = useId()
  return (
    <fieldset className="setting" data-testid="set-status-bar" aria-describedby={hint}>
      <legend>Status bar</legend>
      <div className="setting-choices">
        {PILL_IDS.map((id) => (
          <label key={id} className="choice">
            <input
              type="checkbox"
              checked={!hidden.has(id)}
              onChange={(e) => setPillShown(id, e.target.checked)}
              data-testid={`show-pill-${id}`}
            />
            {PILL_NAMES[id]}
          </label>
        ))}
      </div>
      <p className="detail" id={hint}>
        {t('display.statusBar.hint')}
      </p>
    </fieldset>
  )
}

export default function DisplaySettings() {
  const [prefs, update] = useDisplayPrefs()
  const [theme, setTheme] = useThemePref()
  const lookups = useLookupChoices()
  const set =
    <K extends keyof DisplayPrefs>(key: K) =>
    (v: DisplayPrefs[K]) =>
      update({ [key]: v } as Partial<DisplayPrefs>)
  const lookupTip = `${t('display.lookup.tip')} ${prefs.lookup === 'station' ? t('display.lookup.following') : t('display.lookup.own')}`
  return (
    <form className="display-settings" onSubmit={(e) => e.preventDefault()}>
      <p className="detail display-intro">{t('display.intro')}</p>
      <LanguageSetting />
      <Choice legend="Theme" value={theme} options={THEMES} onChange={setTheme} testId="set-theme" />
      <Choice legend="Clock" value={prefs.clock} options={CLOCKS} onChange={set('clock')} testId="set-clock" />
      <Choice
        legend={t('display.zone.legend')}
        value={prefs.zone}
        options={ZONES.map((z) => [z, t(z === 'utc' ? 'display.zone.utc' : 'display.zone.local')] as const)}
        onChange={set('zone')}
        testId="set-zone"
      />
      <Choice
        legend={t('display.help.legend')}
        value={prefs.help}
        options={HELPS.map((v) => [v, t(v === 'brief' ? 'display.help.brief' : 'display.help.detailed')] as const)}
        onChange={set('help')}
        testId="set-help"
        hint={t('display.help.hint')}
      />
      <Pick
        label="Short key-ups (kerchunks)"
        value={prefs.kerchunkS}
        options={KERCHUNKS}
        onChange={set('kerchunkS')}
        testId="set-kerchunks"
        tip={t('display.kerchunks.tip')}
      />
      <Pick label="Calls on the Activity card" value={prefs.rows} options={ROWS} onChange={set('rows')} testId="set-rows" />
      <Pick label="History window" value={prefs.window} options={WINDOWS} onChange={set('window')} testId="set-window" />
      <Pick
        label="Callsign lookup links"
        value={prefs.lookup}
        options={lookups}
        onChange={set('lookup')}
        testId="set-lookup"
        hint={t('display.lookup.hint')}
        tip={lookupTip}
      />
      <Choice legend="Units" value={prefs.units} options={UNITS} onChange={set('units')} testId="set-units" />
      <DuckSetting />
      <StatusBarSettings />
      <CardSettings />
      <AnnounceSetting />
      <Choice
        legend={t('gps.display.legend')}
        value={prefs.satellites}
        options={SATELLITES.map((v) => [v, satellitesLabel(v)] as const)}
        onChange={set('satellites')}
        testId="set-satellites"
        tip={t('gps.display.hint')}
      />
      <p>
        <button
          type="button"
          className="button"
          onClick={() => {
            duckPref.set(true)
            update(DISPLAY_DEFAULTS)
            setTheme('system')
            resetPills()
            announcePref.set(false)
            languagePref.set('auto')
            cardPref.set({ collapsed: [...CARD_DEFAULTS.collapsed], openOnProblems: [...CARD_DEFAULTS.openOnProblems] })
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
