// A problem message with its next step's place as a link (#108): where the
// text names System → Logs, those words open the log. The link's name is its
// visible text, so voice control and screen readers find it by what is
// shown (decision 54). Messages stay plain strings everywhere else.
import { Fragment } from 'react'
import Link from './Link.tsx'
import { logsPlace } from './httpError.ts'
import './problem.css'

export const LOGS_PATH = '/system/logs'

export default function ProblemText({ text }: { text: string }) {
  const place = logsPlace()
  const parts = text.split(place)
  if (parts.length === 1) return <>{text}</>
  return (
    <>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 && (
            <Link className="problem-link" to={LOGS_PATH}>
              {place}
            </Link>
          )}
          {part}
        </Fragment>
      ))}
    </>
  )
}
