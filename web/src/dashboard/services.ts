import type { Snapshot } from '../feed.ts'

/** Services the image always runs, in display order, with their names. */
const SERVICES: [string, string][] = [
  ['mmdvm-host', 'MMDVM-Host'],
  ['dmr-gateway', 'DMRGateway'],
  ['ysf-gateway', 'YSFGateway'],
]

export function serviceList(snapshot: Snapshot | undefined): [string, string, string | undefined][] {
  const seen = snapshot?.services ?? {}
  const known = SERVICES.map(([id, name]): [string, string, string | undefined] => [id, name, seen[id]])
  const extra = Object.keys(seen)
    .filter((id) => !SERVICES.some(([k]) => k === id))
    .sort()
    .map((id): [string, string, string | undefined] => [id, id, seen[id]])
  return [...known, ...extra]
}
