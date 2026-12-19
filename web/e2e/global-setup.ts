// Wait until every instance answers, create its admin account with the setup
// code from its log (#10, the codes come from scripts/ux-test.sh), and wait
// until the simulator has produced calls, so no test measures a server that
// is still starting. The sessions go to `AUTH_STATE` for every test's browser.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { AUTH_STATE, PASSWORD, SESSIONS, setupCode, type Sessions } from './auth.ts'
import { TARGETS } from './targets.ts'

async function waitFor(what: string, ok: () => Promise<boolean>, seconds: number) {
  for (let i = 0; i < seconds; i++) {
    try {
      if (await ok()) return
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 1000))
  }
  throw new Error(`${what} not ready after ${seconds} s`)
}

/** First-run setup on `url`, as a person does it; returns its session. */
async function createAdmin(name: string, url: string): Promise<Sessions[string]> {
  const res = await fetch(`${url}/api/v1/auth/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ setup_code: setupCode(name), username: 'admin', password: PASSWORD }),
  })
  if (res.status !== 201) throw new Error(`${name}: setup returned HTTP ${res.status}: ${await res.text()}`)
  const id = /fsp_session=([0-9a-f]+)/.exec(res.headers.get('set-cookie') ?? '')?.[1]
  const csrf = ((await res.json()) as { csrf_token: string }).csrf_token
  if (!id) throw new Error(`${name}: no session cookie after setup`)
  return { id, csrf }
}

export default async function globalSetup() {
  const sessions: Sessions = {}
  for (const [name, url] of Object.entries(TARGETS)) {
    await waitFor(`${name} (${url})`, async () => (await fetch(`${url}/api/v1/health`)).ok, 60)
    sessions[url] = await createAdmin(name, url)
  }
  const cookie = (host: string, id: string) => ({
    name: 'fsp_session',
    value: id,
    domain: host,
    path: '/',
    expires: -1,
    httpOnly: true,
    secure: false,
    sameSite: 'Strict' as const,
  })
  const sim = sessions[TARGETS.sim]!
  const state = {
    cookies: [
      ...Object.entries(sessions).map(([url, s]) => cookie(new URL(url).hostname, s.id)),
      // The cuttable proxy in flows.e2e.ts serves the simulator on 127.0.0.1.
      cookie('127.0.0.1', sim.id),
    ],
    origins: [],
  }
  mkdirSync(dirname(AUTH_STATE), { recursive: true })
  writeFileSync(AUTH_STATE, JSON.stringify(state))
  writeFileSync(SESSIONS, JSON.stringify(sessions))
  await waitFor(
    'simulated calls',
    async () => {
      const res = await fetch(`${TARGETS.sim}/api/v1/status`, {
        headers: { Cookie: `fsp_session=${sim.id}` },
      })
      const s = (await res.json()) as { last_heard: unknown[] }
      return s.last_heard.length >= 5
    },
    90,
  )
}
