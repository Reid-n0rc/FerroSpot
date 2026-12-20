// The demo's reflector list (#353): what `GET /api/v1/hostfiles/ysf-reflectors`
// answers on a hotspot, with a handful of entries. Names and IDs in the
// shape of the real host files; the demo's own reflector is made up.
const YSF: [string, string, string][] = [
  ['12345', 'DEMO-REFLECTOR', 'FerroSpot demo (made up)'],
  ['32453', 'US-KCWide', 'Kansas City Wide'],
  ['00001', 'US-America Link', 'USA nationwide'],
  ['27015', 'DE-Germany', 'Deutschland'],
  ['85543', 'GB-UK Wide', 'United Kingdom'],
  ['56070', 'FR-Wires-X France', 'France'],
  ['42430', 'US-Alabama Link', 'Alabama'],
  ['09104', 'IT-YSF Italia', 'Italia'],
  ['00002', 'XX-Parrot', 'Parrot / test'],
]
const FCS: [string, string][] = [
  ['FCS00100', 'Repeater'],
  ['FCS00101', 'Deutschland'],
  ['FCS00290', 'Room 90'],
  ['FCS00291', 'Room 91'],
  ['FCS00310', 'Nederland'],
  ['FCS00420', 'Austria'],
]

/** The list as the server sends it; `generatedAt` is when it was made. */
export function demoReflectors(now: number) {
  return {
    ysf: { state: 'ok', generated_at: new Date(now - 2 * 86_400_000).toISOString().replace(/\.\d+Z$/, 'Z'), modified: null, entries: YSF },
    fcs: { state: 'ok', entries: FCS },
  }
}
