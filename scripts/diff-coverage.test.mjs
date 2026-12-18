// Unit tests for scripts/diff-coverage.mjs. Run: node --test scripts/
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import {
  MAX_BLOCK,
  evaluate,
  findExemptions,
  main,
  normalise,
  parseDiff,
  parseLcov,
} from './diff-coverage.mjs'

test('parseLcov keeps the highest count per line and merges repeated records', () => {
  const lcov = [
    'TN:',
    'SF:/repo/a.rs',
    'DA:1,0',
    'DA:2,3',
    'DA:1,4',
    'end_of_record',
    'SF:/repo/a.rs',
    'DA:3,0',
    'end_of_record',
    'DA:9,9',
    'SF:src/b.ts',
    'DA:5,1,checksum',
    'DA:x,1',
    'end_of_record',
  ].join('\n')
  const files = parseLcov(lcov)
  assert.deepEqual([...files.keys()], ['/repo/a.rs', 'src/b.ts'])
  assert.deepEqual([...files.get('/repo/a.rs')], [[1, 4], [2, 3], [3, 0]])
  assert.deepEqual([...files.get('src/b.ts')], [[5, 1]])
})

test('parseLcov accepts CRLF line endings', () => {
  const files = parseLcov('SF:a.ts\r\nDA:1,0\r\nend_of_record\r\n')
  assert.deepEqual([...files.get('a.ts')], [[1, 0]])
})

test('parseDiff collects added line numbers per file', () => {
  const diff = [
    'diff --git a/src/a.rs b/src/a.rs',
    'index 1..2 100644',
    '--- a/src/a.rs',
    '+++ b/src/a.rs',
    '@@ -3 +3 @@ fn x()',
    '-old',
    '+new',
    '@@ -10,0 +11,2 @@',
    '+added one',
    '+added two',
    'diff --git a/gone.rs b/gone.rs',
    'deleted file mode 100644',
    '--- a/gone.rs',
    '+++ /dev/null',
    '@@ -1 +0,0 @@',
    '-bye',
    'diff --git a/new.ts b/new.ts',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/new.ts',
    '@@ -0,0 +1,3 @@',
    // Content lines that start with "++ " and "-- " are not headers.
    '+++ b/not-a-file',
    '+--- a/neither',
    '+third',
  ].join('\n')
  const changed = parseDiff(diff)
  assert.deepEqual([...changed.keys()], ['src/a.rs', 'new.ts'])
  assert.deepEqual([...changed.get('src/a.rs')], [3, 11, 12])
  assert.deepEqual([...changed.get('new.ts')], [1, 2, 3])
})

test('parseDiff ignores binary files and pure renames', () => {
  const diff = [
    'diff --git a/img.png b/img.png',
    'Binary files a/img.png and b/img.png differ',
    'diff --git a/x.rs b/y.rs',
    'similarity index 100%',
    'rename from x.rs',
    'rename to y.rs',
  ].join('\n')
  assert.equal(parseDiff(diff).size, 0)
})

test('findExemptions handles line markers and bounded blocks', () => {
  const src = [
    'a()',
    'b() // coverage: ignore unreachable on Linux',
    '// coverage: ignore-start needs a real modem',
    'c()',
    'd()',
    '// coverage: ignore-end',
    'e()',
    '/* coverage: ignore covered by smoke test */',
  ]
  const { exempt, errors } = findExemptions(src)
  assert.deepEqual(errors, [])
  assert.deepEqual([...exempt.keys()], [2, 4, 5, 8])
  assert.equal(exempt.get(4), 'needs a real modem')
  assert.equal(exempt.get(8), 'covered by smoke test')
})

test('findExemptions rejects markers without a reason, unbalanced and long blocks', () => {
  const noReason = findExemptions(['x() // coverage: ignore', '// coverage: ignore-start   '], 'f')
  assert.deepEqual(noReason.errors, [
    'f:1: coverage: ignore needs a reason',
    'f:2: coverage: ignore-start needs a reason',
  ])
  assert.equal(noReason.exempt.size, 0)

  const unbalanced = findExemptions(
    ['// coverage: ignore-end', '// coverage: ignore-start r', '// coverage: ignore-start r'],
    'f',
  )
  assert.deepEqual(unbalanced.errors, [
    'f:1: coverage: ignore-end without ignore-start',
    'f:3: nested coverage: ignore-start',
    'f:2: coverage: ignore-start without ignore-end',
  ])

  const body = Array.from({ length: MAX_BLOCK + 1 }, () => 'x()')
  const long = findExemptions(
    ['// coverage: ignore-start r', ...body, '// coverage: ignore-end'],
    'f',
  )
  assert.deepEqual(long.errors, [
    `f:1: ignored block is ${MAX_BLOCK + 1} lines; the limit is ${MAX_BLOCK}`,
  ])

  const words = findExemptions(['// coverage: ignored-ish words', '// coverage: ignorefoo'], 'f')
  assert.deepEqual(words.errors, [])
  assert.equal(words.exempt.size, 0)
})

test('normalise maps absolute and relative lcov paths to repo-relative ones', () => {
  assert.equal(normalise('/r/crates/a/src/x.rs', '/r'), 'crates/a/src/x.rs')
  assert.equal(normalise('src/App.tsx', '/r', 'web'), 'web/src/App.tsx')
  assert.equal(normalise('src/App.tsx', '/r'), 'src/App.tsx')
})

test('evaluate reports uncovered changed lines and honours exemptions', () => {
  const coverage = new Map([['a.rs', new Map([[1, 1], [2, 0], [3, 0], [4, 0]])]])
  const changed = new Map([
    ['a.rs', new Set([4, 1, 2, 3, 9])],
    ['docs/x.md', new Set([1])],
  ])
  const files = {
    'a.rs': ['ok()', 'bad()', 'skip() // coverage: ignore tested in smoke test', 'worse()'],
    // Never read: files without coverage data are skipped before markers are checked.
    'docs/x.md': ['// coverage: ignore-start'],
  }
  const result = evaluate(coverage, changed, (f) => files[f] ?? null)
  assert.equal(result.coverable, 4)
  assert.deepEqual(result.uncovered, [
    { file: 'a.rs', line: 2, text: 'bad()' },
    { file: 'a.rs', line: 4, text: 'worse()' },
  ])
  assert.deepEqual(result.exempted, [{ file: 'a.rs', line: 3, reason: 'tested in smoke test' }])
  assert.deepEqual(result.errors, [])
})

test('evaluate surfaces bad markers in covered files and tolerates a missing source', () => {
  const coverage = new Map([['a.rs', new Map([[1, 0]])]])
  const changed = new Map([['a.rs', new Set([1])]])
  const bad = evaluate(coverage, changed, () => ['x() // coverage: ignore'])
  assert.equal(bad.errors.length, 1)
  assert.equal(bad.uncovered.length, 1)
  const missing = evaluate(coverage, changed, () => null)
  assert.deepEqual(missing.uncovered, [{ file: 'a.rs', line: 1, text: '' }])
})

test('main rejects bad arguments with status 2', () => {
  const log = []
  const opts = { log: (m) => log.push(m), git: () => '' }
  assert.equal(main([], opts), 2)
  assert.equal(main(['--lcov'], opts), 2)
  assert.equal(main(['--bogus', 'x', '--lcov', 'a'], opts), 2)
  const out = log.join('\n')
  assert.match(out, /at least one --lcov/)
  assert.match(out, /--lcov needs a value/)
  assert.match(out, /unknown argument: --bogus/)
})

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' })
}

test('main runs end to end against a real git repository', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'diffcov-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'config', 'user.email', 'test@example.invalid')
  git(dir, 'config', 'user.name', 'test')
  git(dir, 'config', 'commit.gpgsign', 'false')
  mkdirSync(path.join(dir, 'web', 'src'), { recursive: true })
  writeFileSync(path.join(dir, 'lib.rs'), 'a\nb\n')
  writeFileSync(path.join(dir, 'web', 'src', 'x.ts'), 'p\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-qm', 'base')
  git(dir, 'checkout', '-qb', 'topic')
  writeFileSync(path.join(dir, 'lib.rs'), 'a\nb\nc\nd // coverage: ignore no test can reach it\n')
  writeFileSync(path.join(dir, 'web', 'src', 'x.ts'), 'p\nq\n')
  writeFileSync(path.join(dir, 'README.md'), 'docs\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-qm', 'change')

  // realpath: macOS tmpdir is a symlink, and git reports the resolved root.
  const root = git(dir, 'rev-parse', '--show-toplevel').trim()
  const rust = path.join(dir, 'rust.lcov')
  const web = path.join(dir, 'web.lcov')
  writeFileSync(rust, `SF:${path.join(root, 'lib.rs')}\nDA:1,1\nDA:3,0\nDA:4,0\nend_of_record\n`)
  writeFileSync(web, 'SF:src/x.ts\nDA:1,1\nDA:2,5\nend_of_record\n')

  const log = []
  const status = main(['--base', 'main', '--lcov', rust, '--lcov', `${web}=web`], {
    cwd: dir,
    log: (m) => log.push(m),
  })
  const out = log.join('\n')
  assert.equal(status, 1, out)
  assert.match(out, /::error file=lib\.rs,line=3::/)
  assert.match(out, /exempt: lib\.rs:4 \(no test can reach it\)/)
  assert.match(out, /1\/3 changed coverable lines covered \(1 exempt, 1 uncovered\)/)

  writeFileSync(rust, `SF:${path.join(root, 'lib.rs')}\nDA:3,2\nend_of_record\n`)
  const ok = []
  assert.equal(main(['--base', 'main', '--lcov', rust], { cwd: dir, log: (m) => ok.push(m) }), 0)
  assert.match(ok.join('\n'), /1\/1 changed coverable lines covered/)

  assert.equal(main(['--lcov', path.join(dir, 'missing')], { cwd: dir, log: () => {} }), 2)
})
