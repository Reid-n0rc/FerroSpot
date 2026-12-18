#!/usr/bin/env node
// Diff coverage: every changed, coverable line must be covered by a test.
//
// Reads one or more lcov files and the diff of the current checkout against
// the merge base with a base ref, and fails listing every added or changed
// line that the lcov data marks as coverable but never ran.
//
// Usage:
//   node scripts/diff-coverage.mjs [--base origin/main]
//     --lcov target/lcov.info [--lcov web/coverage/lcov.info=web] ...
//
// `--lcov <file>=<dir>` resolves relative source paths in that lcov file
// against <dir> (vitest writes paths relative to web/). Absolute paths
// (cargo-llvm-cov) are made relative to the repository root.
//
// Escape hatch, for lines a test cannot reasonably reach (see
// docs/methodology.md). A reason is required and is printed in the CI log:
//   some_code(); // coverage: ignore <reason>
//   // coverage: ignore-start <reason>
//   ...at most MAX_BLOCK lines...
//   // coverage: ignore-end
//
// Exit status: 0 all covered, 1 uncovered lines or a bad marker, 2 usage error.

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const MAX_BLOCK = 30
const MARKER = /coverage:\s*ignore(-start|-end)?(?![\w-])(.*)$/

/** Parse lcov text into Map<sourcePath, Map<line, hits>>, keeping the highest count. */
export function parseLcov(text) {
  const files = new Map()
  let current = null
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (line.startsWith('SF:')) {
      const sf = line.slice(3)
      if (!files.has(sf)) files.set(sf, new Map())
      current = files.get(sf)
    } else if (line.startsWith('DA:') && current) {
      const [num, hits] = line.slice(3).split(',')
      const n = Number.parseInt(num, 10)
      const h = Number.parseInt(hits, 10)
      if (Number.isInteger(n) && Number.isInteger(h)) {
        current.set(n, Math.max(current.get(n) ?? 0, h))
      }
    } else if (line === 'end_of_record') {
      current = null
    }
  }
  return files
}

/** Parse `git diff -U0` output into Map<path, Set<new line number>> of added lines. */
export function parseDiff(text) {
  const changed = new Map()
  let file = null
  let next = 0
  // File headers only appear between `diff --git` and the first hunk, so an
  // added line whose content starts with "++ " is never mistaken for one.
  let inHeader = false
  for (const line of text.split('\n')) {
    if (line.startsWith('diff ')) {
      inHeader = true
      file = null
      continue
    }
    if (inHeader) {
      if (line.startsWith('+++ ')) {
        const target = line.slice(4)
        file = target === '/dev/null' ? null : target.replace(/^b\//, '')
        if (file && !changed.has(file)) changed.set(file, new Set())
        continue
      }
      if (!line.startsWith('@@')) continue
      inHeader = false
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (hunk) {
      next = Number.parseInt(hunk[1], 10)
      continue
    }
    if (file && line.startsWith('+')) {
      changed.get(file).add(next)
      next += 1
    }
  }
  return changed
}

/**
 * Find escape-hatch markers in a file's lines (1-based numbering).
 * Returns { exempt: Map<line, reason>, errors: string[] }.
 */
export function findExemptions(lines, file = '<file>') {
  const exempt = new Map()
  const errors = []
  let block = null
  lines.forEach((text, i) => {
    const n = i + 1
    const m = MARKER.exec(text)
    if (!m) {
      if (block) exempt.set(n, block.reason)
      return
    }
    const kind = m[1] ?? ''
    const reason = m[2].replace(/\*\/\s*$/, '').trim()
    if (kind === '-end') {
      if (!block) errors.push(`${file}:${n}: coverage: ignore-end without ignore-start`)
      else if (n - block.start - 1 > MAX_BLOCK) {
        errors.push(
          `${file}:${block.start}: ignored block is ${n - block.start - 1} lines; ` +
            `the limit is ${MAX_BLOCK}`,
        )
      }
      block = null
      return
    }
    if (!reason) {
      errors.push(`${file}:${n}: coverage: ignore${kind} needs a reason`)
      return
    }
    if (kind === '-start') {
      if (block) errors.push(`${file}:${n}: nested coverage: ignore-start`)
      else block = { start: n, reason }
      return
    }
    exempt.set(n, reason)
  })
  if (block) errors.push(`${file}:${block.start}: coverage: ignore-start without ignore-end`)
  return { exempt, errors }
}

/** Resolve an lcov source path to a path relative to the repository root. */
export function normalise(sf, repoRoot, baseDir) {
  const abs = path.isAbsolute(sf) ? sf : path.resolve(repoRoot, baseDir ?? '', sf)
  return path.relative(repoRoot, abs).split(path.sep).join('/')
}

/**
 * Compare changed lines with coverage.
 * coverage: Map<repo-relative path, Map<line, hits>>
 * changed: Map<repo-relative path, Set<line>>
 * readLines: (path) => string[] | null
 */
export function evaluate(coverage, changed, readLines) {
  const uncovered = []
  const exempted = []
  const errors = []
  let coverable = 0
  for (const [file, lines] of changed) {
    const hits = coverage.get(file)
    // Files without coverage data (docs, scripts, this file) are not checked.
    if (!hits) continue
    const source = readLines(file)
    // Markers anywhere in a changed source file are checked, so a bad one can't hide.
    const ex = source ? findExemptions(source, file) : { exempt: new Map(), errors: [] }
    errors.push(...ex.errors)
    for (const n of [...lines].sort((a, b) => a - b)) {
      if (!hits.has(n)) continue
      coverable += 1
      if (hits.get(n) > 0) continue
      const text = source?.[n - 1] ?? ''
      if (ex.exempt.has(n)) exempted.push({ file, line: n, reason: ex.exempt.get(n) })
      else uncovered.push({ file, line: n, text })
    }
  }
  return { coverable, uncovered, exempted, errors }
}

function parseArgs(argv) {
  const opts = { base: 'origin/main', lcov: [] }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    const value = argv[i + 1]
    if ((arg === '--base' || arg === '--lcov') && value === undefined) {
      throw new Error(`${arg} needs a value`)
    }
    if (arg === '--base') {
      opts.base = value
      i += 1
    } else if (arg === '--lcov') {
      const eq = value.indexOf('=')
      opts.lcov.push(
        eq === -1 ? { file: value } : { file: value.slice(0, eq), dir: value.slice(eq + 1) },
      )
      i += 1
    } else {
      throw new Error(`unknown argument: ${arg}`)
    }
  }
  if (opts.lcov.length === 0) throw new Error('at least one --lcov file is required')
  return opts
}

export function main(argv, { cwd = process.cwd(), log = console.log, git = runGit } = {}) {
  let opts
  try {
    opts = parseArgs(argv)
  } catch (err) {
    log(`diff-coverage: ${err.message}`)
    return 2
  }
  const repoRoot = git(['rev-parse', '--show-toplevel'], cwd).trim()
  const coverage = new Map()
  for (const { file, dir } of opts.lcov) {
    const lcovPath = path.resolve(cwd, file)
    if (!existsSync(lcovPath)) {
      log(`diff-coverage: lcov file not found: ${file}`)
      return 2
    }
    for (const [sf, lines] of parseLcov(readFileSync(lcovPath, 'utf8'))) {
      const rel = normalise(sf, repoRoot, dir)
      const merged = coverage.get(rel) ?? new Map()
      for (const [n, h] of lines) merged.set(n, Math.max(merged.get(n) ?? 0, h))
      coverage.set(rel, merged)
    }
  }
  const diff = git(
    ['-c', 'core.quotePath=false', 'diff', '--no-color', '--no-ext-diff', '-U0',
      '--diff-filter=AMR', `${opts.base}...HEAD`],
    repoRoot,
  )
  const changed = parseDiff(diff)
  const readLines = (rel) => {
    const abs = path.join(repoRoot, rel)
    return existsSync(abs) ? readFileSync(abs, 'utf8').split('\n') : null
  }
  const result = evaluate(coverage, changed, readLines)

  for (const e of result.exempted) {
    log(`exempt: ${e.file}:${e.line} (${e.reason})`)
  }
  for (const e of result.errors) {
    log(`::error::${e}`)
  }
  for (const u of result.uncovered) {
    log(`::error file=${u.file},line=${u.line}::line not covered by any test`)
    log(`  ${u.file}:${u.line}: ${u.text.trim()}`)
  }
  const covered = result.coverable - result.uncovered.length - result.exempted.length
  log(
    `diff-coverage: ${covered}/${result.coverable} changed coverable lines covered` +
      ` (${result.exempted.length} exempt, ${result.uncovered.length} uncovered) vs ${opts.base}`,
  )
  return result.uncovered.length === 0 && result.errors.length === 0 ? 0 : 1
}

function runGit(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exitCode = main(process.argv.slice(2))
}
