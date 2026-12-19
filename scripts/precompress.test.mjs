// Unit tests for precompress.mjs (`node --test scripts/`).
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { gunzipSync } from 'node:zlib'
import { compress, listFiles, main, MIN_BYTES, precompress } from './precompress.mjs'

const text = Buffer.from('const answer = 42;\n'.repeat(200))

test('text files above the floor get a smaller gzip copy', () => {
  const gz = compress('assets/index-abc.js', text)
  assert.ok(gz && gz.length < text.length)
  assert.deepEqual(gunzipSync(gz), text)
  for (const name of ['a.css', 'index.html', 'brand/x.svg', 'third-party/npm.json', 'm.webmanifest']) {
    assert.ok(compress(name, text), name)
  }
})

test('small, binary and incompressible files are left alone', () => {
  assert.equal(compress('tiny.js', Buffer.alloc(MIN_BYTES - 1, 97)), undefined)
  assert.equal(compress('apple-touch-icon.png', text), undefined)
  // Random bytes: gzip makes them bigger, so no copy.
  const noise = randomBytes(4096)
  assert.equal(compress('noise.txt', noise), undefined)
})

test('precompress writes copies beside the files, nested folders included, and runs twice', () => {
  const dir = mkdtempSync(join(tmpdir(), 'precompress-'))
  mkdirSync(join(dir, 'assets'))
  writeFileSync(join(dir, 'index.html'), '<!doctype html>')
  writeFileSync(join(dir, 'assets', 'app.js'), text)
  writeFileSync(join(dir, 'assets', 'app.css'), text)
  const first = precompress(dir)
  assert.deepEqual(
    first.map((w) => w.file),
    ['assets/app.css', 'assets/app.js'],
  )
  assert.deepEqual(gunzipSync(readFileSync(join(dir, 'assets', 'app.js.gz'))), text)
  assert.equal(existsSync(join(dir, 'index.html.gz')), false)
  // A second run doesn't compress its own copies.
  assert.deepEqual(listFiles(dir), ['assets/app.css', 'assets/app.js', 'index.html'])
  assert.equal(precompress(dir).length, 2)
  assert.equal(existsSync(join(dir, 'assets', 'app.js.gz.gz')), false)
})

test('main needs a directory', () => {
  const dir = mkdtempSync(join(tmpdir(), 'precompress-'))
  writeFileSync(join(dir, 'a.js'), text)
  assert.equal(main([]), 2)
  assert.equal(main([dir]), 0)
  assert.ok(existsSync(join(dir, 'a.js.gz')))
})
