#!/usr/bin/env node
// Third-party licence notices for the About page (#259, decision 49), in one
// small format the web UI's Attributions page reads:
//
//   { "source": "...", "packages": [{ "name", "version", "license", "url"? }],
//     "texts": [{ "license", "text", "packages": [<index into packages>] }] }
//
// Usage:
//   node scripts/third-party-notices.mjs npm <web dir> <out.json>
//       The npm packages in the built UI: the non-dev entries of
//       package-lock.json, with the licence file each one ships.
//   node scripts/third-party-notices.mjs cargo <cargo-about.json> <out.json>
//       The Rust crates in the binaries, from `cargo about generate
//       --format json` (Dockerfile, stage `notices`; about.toml).
//
// No dependencies: it runs in the image build's node stage as it is.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Licence files a package may ship, in order of preference. */
const LICENSE_FILE = /^(licen[cs]e|copying)(\.(md|txt))?$/i

/** Collect texts: identical texts of one licence are kept once. */
function textTable() {
  const texts = []
  const seen = new Map()
  return {
    texts,
    add(license, text, pkg) {
      const body = text.replace(/\r\n/g, '\n').trim()
      if (!body) return
      const key = `${license}\u0000${body}`
      let entry = seen.get(key)
      if (!entry) {
        entry = { license, text: body, packages: [] }
        seen.set(key, entry)
        texts.push(entry)
      }
      if (!entry.packages.includes(pkg)) entry.packages.push(pkg)
    },
  }
}

const webLink = (url) =>
  typeof url === 'string' && /^https?:\/\//.test(url) ? url.replace(/\.git$/, '') : undefined

/** The repository URL of a package.json `repository` field. */
export function repoUrl(repository) {
  const raw = typeof repository === 'string' ? repository : repository?.url
  if (typeof raw !== 'string') return undefined
  const github = /^(?:github:)?([\w.-]+\/[\w.-]+)$/.exec(raw)
  if (github) return `https://github.com/${github[1]}`
  return webLink(raw.replace(/^git\+/, '').replace(/^git:\/\//, 'https://'))
}

/** Notices for the non-dev packages of a package-lock.json (v2/v3).
 * `readPackage(path)` returns `{ manifest, files: { name: text } }`. */
export function npmNotices(lock, readPackage) {
  const packages = []
  const table = textTable()
  const entries = Object.entries(lock.packages ?? {})
    .filter(([path, p]) => path.startsWith('node_modules/') && !p.dev && !p.devOptional && !p.link)
    .sort(([a], [b]) => a.localeCompare(b))
  for (const [path, entry] of entries) {
    const { manifest, files } = readPackage(path)
    const name = manifest.name ?? path.slice(path.lastIndexOf('node_modules/') + 13)
    const license = entry.license ?? manifest.license ?? 'UNKNOWN'
    const index = packages.length
    const url = repoUrl(manifest.repository) ?? webLink(manifest.homepage)
    packages.push({ name, version: entry.version ?? manifest.version ?? '', license, ...(url && { url }) })
    for (const file of Object.keys(files).sort()) {
      if (LICENSE_FILE.test(file)) table.add(license, files[file], index)
    }
  }
  return { source: 'package-lock.json', packages, texts: table.texts }
}

/** Notices from cargo-about's JSON output. */
export function cargoNotices(about, version = '') {
  const packages = []
  const index = new Map()
  const indexOf = (krate) => {
    const key = `${krate.name}@${krate.version}`
    if (!index.has(key)) {
      index.set(key, packages.length)
      const url = webLink(krate.repository)
      packages.push({
        name: krate.name,
        version: krate.version,
        license: krate.license ?? 'UNKNOWN',
        ...(url && { url }),
      })
    }
    return index.get(key)
  }
  for (const c of [...(about.crates ?? [])].sort((a, b) =>
    `${a.package.name}@${a.package.version}`.localeCompare(`${b.package.name}@${b.package.version}`),
  )) {
    indexOf({ ...c.package, license: c.license ?? c.package.license })
  }
  const table = textTable()
  for (const l of about.licenses ?? []) {
    for (const u of l.used_by ?? []) table.add(l.id, l.text ?? '', indexOf(u.crate))
  }
  return { source: `cargo-about${version ? ` ${version}` : ''}`, packages, texts: table.texts }
}

/** Read a package directory below `webDir`: its package.json and licence files. */
function readFromDisk(webDir) {
  return (path) => {
    const dir = join(webDir, path)
    const manifest = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    const files = {}
    for (const f of readdirSync(dir)) {
      if (LICENSE_FILE.test(f)) files[f] = readFileSync(join(dir, f), 'utf8')
    }
    return { manifest, files }
  }
}

export function main(argv) {
  const [kind, input, out] = argv
  let notices
  if (kind === 'npm' && input && out) {
    const lock = JSON.parse(readFileSync(join(input, 'package-lock.json'), 'utf8'))
    notices = npmNotices(lock, readFromDisk(input))
  } else if (kind === 'cargo' && input && out) {
    notices = cargoNotices(JSON.parse(readFileSync(input, 'utf8')), process.env.CARGO_ABOUT_VERSION)
  } else {
    console.error('usage: third-party-notices.mjs npm <web dir> <out.json> | cargo <cargo-about.json> <out.json>')
    return 2
  }
  if (notices.packages.length === 0) {
    console.error(`third-party-notices: no packages found in ${input}`)
    return 1
  }
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, `${JSON.stringify(notices)}\n`)
  console.log(`${out}: ${notices.packages.length} packages, ${notices.texts.length} licence texts`)
  return 0
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2))
}
