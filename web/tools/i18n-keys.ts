// `npm run i18n`: check the catalogues and write src/i18n/keys.gen.ts from
// en.json. `--check` (run before typecheck): fail instead of writing when the
// file is out of date. Node runs this TypeScript directly (type stripping).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkCatalogueFiles, generateKeys, type Arb } from './i18n.ts'

const dir = join(import.meta.dirname, '../src/i18n')
const files = Object.fromEntries(
  readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .map((f) => [f, readFileSync(join(dir, f), 'utf8')]),
)
const problems = checkCatalogueFiles(files)
const source = JSON.parse(files['en.json']!) as Arb
const out = join(dir, 'keys.gen.ts')
const want = generateKeys(source)
let have = ''
try {
  have = readFileSync(out, 'utf8')
} catch {
  // Not generated yet.
}
if (have !== want) {
  if (process.argv.includes('--check')) problems.push('src/i18n/keys.gen.ts is out of date: run `npm run i18n`')
  else writeFileSync(out, want)
}
if (problems.length > 0) {
  console.error(problems.join('\n'))
  process.exit(1)
}
