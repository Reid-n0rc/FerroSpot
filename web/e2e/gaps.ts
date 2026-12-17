// Known UX gaps: issues for what today's UI cannot do yet. Tests that need
// one are `test.fixme` with the issue linked, so the gap shows in every report
// instead of a test quietly passing. When the issue lands, remove the fixme.

export const GAPS = {
  /** First start says what to do next (#109). */
  firstStart: 109,
  /** Config editor: enter settings, apply with progress and result (#40). */
  configEditor: 40,
  /** Config mistakes reported by line and column, with how to fix them (#110). */
  lineColumn: 110,
  /** A clear banner when the connection to the Pi is lost (#111). */
  lostBanner: 111,
  /** Log viewer (#28). */
  logs: 28,
  /** Restart a service from the dashboard (#112). */
  restart: 112,
  /** Show whether each service is running, from the supervisor (#115). */
  serviceState: 115,
} as const
