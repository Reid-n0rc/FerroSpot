// First-run setup prototype: a four-step wizard (station, modem, modes and
// network, review). Opens on its own when no valid config exists (#127).
import { useRef, useState } from 'react'
import { FieldRow, ProtoFlag } from './common.tsx'
import { STEPS, validCallsign } from './data.ts'
import { useDemoNotice } from './hooks.tsx'

export default function SetupPrototype() {
  const [step, setStep] = useState(0)
  const [callsign, setCallsign] = useState('')
  const [error, setError] = useState(false)
  const [notice, notify] = useDemoNotice()
  const heading = useRef<HTMLHeadingElement>(null)

  const go = (to: number) => {
    if (step === 0 && to > 0 && !validCallsign(callsign)) {
      setError(true)
      return
    }
    setError(false)
    setStep(to)
    heading.current?.focus()
  }

  return (
    <div className="proto-setup">
      <h1 tabIndex={-1}>Set up your hotspot</h1>
      <ProtoFlag />
      <ol className="stepper">
        {STEPS.map((s, i) => (
          <li key={s} aria-current={i === step ? 'step' : undefined} data-done={i < step || undefined}>
            <span className="stepper-n">{i + 1}</span>
            <span className="stepper-label">{s}</span>
          </li>
        ))}
      </ol>
      <section className="card proto-step" aria-labelledby="setup-step">
        <h2 id="setup-step" ref={heading} tabIndex={-1}>
          Step {step + 1} of {STEPS.length}: {STEPS[step]}
        </h2>
        {step === 0 && (
          <div className="proto-form">
            <div className="proto-field">
              <label htmlFor="setup-call">Callsign</label>
              <input
                id="setup-call"
                className="mono"
                value={callsign}
                onChange={(e) => setCallsign(e.target.value.toUpperCase())}
                aria-invalid={error || undefined}
                aria-describedby={error ? 'setup-call-err' : undefined}
                placeholder="N0CALL"
              />
              {error && (
                <span id="setup-call-err" className="field-error">
                  Enter a callsign: letters and digits, with at least one digit.
                </span>
              )}
            </div>
            <FieldRow field={{ kind: 'number', label: 'DMR ID (optional)', value: '', hint: 'Needed for DMR networks.' }} />
          </div>
        )}
        {step === 1 && (
          <div className="proto-form">
            <p className="detail">Found one modem on /dev/ttyAMA0 (simulated).</p>
            <FieldRow field={{ kind: 'select', label: 'Modem', value: 'MMDVM HS hat (simplex)', options: ['MMDVM HS hat (simplex)', 'MMDVM HS dual hat (duplex)'] }} />
            <FieldRow field={{ kind: 'number', label: 'Frequency', value: '438.800000', unit: 'MHz', mono: true }} />
          </div>
        )}
        {step === 2 && (
          <div className="proto-form">
            <FieldRow field={{ kind: 'toggle', label: 'DMR', mode: 'dmr', value: true }} />
            <FieldRow field={{ kind: 'toggle', label: 'YSF', mode: 'ysf', value: true }} />
            <FieldRow field={{ kind: 'select', label: 'DMR network', value: 'Demo network', options: ['Demo network', 'Custom server'] }} />
            <FieldRow field={{ kind: 'secret', label: 'Hotspot password', value: '' }} />
          </div>
        )}
        {step === 3 && (
          <dl className="status-list">
            {[
              ['Callsign', callsign],
              ['Modem', 'MMDVM HS hat on /dev/ttyAMA0, 438.800 MHz'],
              ['Modes', 'DMR, YSF'],
              ['DMR network', 'Demo network'],
            ].map(([k, v]) => (
              <div className="status-row" key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
        )}
        <div className="proto-actions">
          {step > 0 && (
            <button type="button" className="button ghost" onClick={() => go(step - 1)}>
              Back
            </button>
          )}
          {step < STEPS.length - 1 ? (
            <button type="button" className="button primary" onClick={() => go(step + 1)}>
              Next
            </button>
          ) : (
            <button type="button" className="button primary" onClick={() => notify('Setup finished')}>
              Finish setup
            </button>
          )}
        </div>
        {notice}
      </section>
    </div>
  )
}
