// Unit tests for third-party-notices.mjs (`node --test scripts/`).
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { cargoNotices, main, npmNotices, repoUrl } from './third-party-notices.mjs'

test('repository fields become web links', () => {
  assert.equal(repoUrl('facebook/react'), 'https://github.com/facebook/react')
  assert.equal(repoUrl('github:facebook/react'), 'https://github.com/facebook/react')
  assert.equal(
    repoUrl({ type: 'git', url: 'git+https://github.com/facebook/react.git' }),
    'https://github.com/facebook/react',
  )
  assert.equal(repoUrl({ url: 'git://github.com/a/b.git' }), 'https://github.com/a/b')
  assert.equal(repoUrl({ url: 'ssh://git@x/y' }), undefined)
  assert.equal(repoUrl(undefined), undefined)
})

test('npm: only shipped packages, identical licence texts kept once', () => {
  const lock = {
    packages: {
      '': { name: 'ferrospot-web' },
      'node_modules/react': { version: '19.3.1', license: 'MIT' },
      'node_modules/scheduler': { version: '0.28.0' },
      'node_modules/vite': { version: '8.0.0', license: 'MIT', dev: true },
      'node_modules/fsevents': { version: '2.0.0', devOptional: true },
      'node_modules/linked': { link: true },
    },
  }
  const disk = {
    'node_modules/react': {
      manifest: { name: 'react', repository: 'facebook/react' },
      files: { LICENSE: 'MIT License\r\n\r\nCopyright Meta\n', 'README.md': 'no' },
    },
    'node_modules/scheduler': {
      manifest: { name: 'scheduler', license: 'MIT', homepage: 'https://react.dev' },
      files: { 'LICENSE.md': 'MIT License\n\nCopyright Meta', COPYING: '  ' },
    },
  }
  const n = npmNotices(lock, (path) => disk[path])
  assert.equal(n.source, 'package-lock.json')
  assert.deepEqual(n.packages, [
    { name: 'react', version: '19.3.1', license: 'MIT', url: 'https://github.com/facebook/react' },
    { name: 'scheduler', version: '0.28.0', license: 'MIT', url: 'https://react.dev' },
  ])
  assert.deepEqual(n.texts, [{ license: 'MIT', text: 'MIT License\n\nCopyright Meta', packages: [0, 1] }])
  // A package with no name or version anywhere, and an empty lock.
  const bare = npmNotices({ packages: { 'node_modules/@s/x': {} } }, () => ({ manifest: {}, files: {} }))
  assert.deepEqual(bare.packages, [{ name: '@s/x', version: '', license: 'UNKNOWN' }])
  assert.deepEqual(npmNotices({}, () => ({})).packages, [])
})

test('cargo: crates and the licence texts that cover them', () => {
  const a = { name: 'a', version: '1.0.0', repository: 'https://github.com/x/a.git', license: 'MIT' }
  const b = { name: 'b', version: '2.0.0', license: 'Apache-2.0' }
  const about = {
    crates: [
      { package: b, license: 'Apache-2.0 OR MIT' },
      { package: a, license: 'MIT' },
    ],
    licenses: [
      { id: 'MIT', text: 'mit text', used_by: [{ crate: a }, { crate: b }] },
      { id: 'MIT', text: 'mit text\n', used_by: [{ crate: a }] },
      { id: 'Apache-2.0', text: 'apache', used_by: [{ crate: b }, { crate: { name: 'c', version: '3' } }] },
      { id: 'Zlib', used_by: [{ crate: a }] },
      { id: 'ISC', text: 'isc' },
    ],
  }
  const n = cargoNotices(about, '0.9.3')
  assert.equal(n.source, 'cargo-about 0.9.3')
  assert.deepEqual(n.packages, [
    { name: 'a', version: '1.0.0', license: 'MIT', url: 'https://github.com/x/a' },
    { name: 'b', version: '2.0.0', license: 'Apache-2.0 OR MIT' },
    { name: 'c', version: '3', license: 'UNKNOWN' },
  ])
  assert.deepEqual(n.texts, [
    { license: 'MIT', text: 'mit text', packages: [0, 1] },
    { license: 'Apache-2.0', text: 'apache', packages: [1, 2] },
  ])
  assert.equal(cargoNotices({}).source, 'cargo-about')
})

test('main writes the file and refuses bad usage or nothing found', () => {
  const dir = mkdtempSync(join(tmpdir(), 'notices-'))
  const web = join(dir, 'web')
  mkdirSync(join(web, 'node_modules', 'react'), { recursive: true })
  writeFileSync(
    join(web, 'package-lock.json'),
    JSON.stringify({ packages: { 'node_modules/react': { version: '1', license: 'MIT' } } }),
  )
  writeFileSync(join(web, 'node_modules', 'react', 'package.json'), '{"name":"react"}')
  writeFileSync(join(web, 'node_modules', 'react', 'LICENSE'), 'MIT text')
  const out = join(dir, 'out', 'npm.json')
  assert.equal(main(['npm', web, out]), 0)
  const n = JSON.parse(readFileSync(out, 'utf8'))
  assert.equal(n.packages[0].name, 'react')
  assert.equal(n.texts[0].text, 'MIT text')

  const about = join(dir, 'about.json')
  writeFileSync(about, JSON.stringify({ crates: [{ package: { name: 'a', version: '1' }, license: 'MIT' }] }))
  assert.equal(main(['cargo', about, join(dir, 'rust.json')]), 0)
  writeFileSync(about, '{}')
  assert.equal(main(['cargo', about, join(dir, 'empty.json')]), 1)
  assert.equal(main(['npm']), 2)
  assert.equal(main([]), 2)
})
