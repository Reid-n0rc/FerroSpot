#!/usr/bin/env node
// Precompress the built web UI (#267): writes `<file>.gz` (gzip -9) beside
// every text file in the directory that gzip makes smaller, so the binary
// can send it with `Content-Encoding: gzip` instead of the raw bytes. The Pi
// never compresses at run time, and a phone on weak Wi-Fi gets about a third
// of the bytes (the JS bundle: 342 KB raw, 108 KB gzipped).
//
// Usage: node scripts/precompress.mjs <dist dir>
//
// No dependencies: it runs in the image build's node stage as it is.
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { constants, gzipSync } from 'node:zlib'

/** Files worth compressing: text formats. Images like PNG are compressed already. */
export const COMPRESSIBLE = /\.(js|mjs|css|html|svg|json|txt|webmanifest)$/i

/** Below this, the gzip header and a round trip's worth of bytes don't pay. */
export const MIN_BYTES = 1024

/** The gzip copy of `data`, or undefined when it isn't worth sending. */
export function compress(name, data) {
  if (!COMPRESSIBLE.test(name) || data.length < MIN_BYTES) return undefined
  const gz = gzipSync(data, { level: constants.Z_BEST_COMPRESSION })
  return gz.length < data.length ? gz : undefined
}

/** Every file under `dir`, relative paths, `.gz` copies left out. */
export function listFiles(dir, prefix = '') {
  const out = []
  for (const name of readdirSync(join(dir, prefix)).sort()) {
    const rel = prefix ? `${prefix}/${name}` : name
    if (statSync(join(dir, rel)).isDirectory()) out.push(...listFiles(dir, rel))
    else if (!name.endsWith('.gz')) out.push(rel)
  }
  return out
}

/** Write the `.gz` copies under `dir`; returns what was written. */
export function precompress(dir) {
  const written = []
  for (const rel of listFiles(dir)) {
    const data = readFileSync(join(dir, rel))
    const gz = compress(rel, data)
    if (!gz) continue
    writeFileSync(join(dir, `${rel}.gz`), gz)
    written.push({ file: rel, raw: data.length, gzip: gz.length })
  }
  return written
}

export function main(argv) {
  const [dir] = argv
  if (!dir) {
    console.error('usage: precompress.mjs <dist dir>')
    return 2
  }
  const written = precompress(dir)
  const raw = written.reduce((n, w) => n + w.raw, 0)
  const gzip = written.reduce((n, w) => n + w.gzip, 0)
  console.log(`${dir}: ${written.length} files precompressed, ${raw} → ${gzip} bytes`)
  return 0
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2))
}
