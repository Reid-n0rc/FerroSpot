// Wait until every instance answers and the simulator has produced calls, so
// no test measures a server that is still starting.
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

export default async function globalSetup() {
  for (const [name, url] of Object.entries(TARGETS)) {
    await waitFor(`${name} (${url})`, async () => (await fetch(`${url}/api/v1/health`)).ok, 60)
  }
  await waitFor(
    'simulated calls',
    async () => {
      const s = (await (await fetch(`${TARGETS.sim}/api/v1/status`)).json()) as {
        last_heard: unknown[]
      }
      return s.last_heard.length >= 5
    },
    90,
  )
}
