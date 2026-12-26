// Unit tests for scripts/decisions.mjs. Run: node --test scripts/
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import { BEGIN, END, analyse, check, main, renderIndex, spliceIndex } from './decisions.mjs'

const file = (name, topic = 'A topic') => {
  const n = name.slice(0, 4)
  return { name, text: `# ${n} · ${topic}\n\n**Decision:** x\n\n**Why:** y\n` }
}
const good = () => [file('0001-one.md', 'One'), file('0002-two.md', 'Two')]
const indexFor = (entries, around = ['# Decisions\n\nIntro.\n\n', '\n\n## Notes\n']) =>
  around[0] + renderIndex(analyse(entries).decisions) + around[1]

test('a clean set passes and names the next free number', () => {
  const entries = good()
  const { errors, next } = check(entries, indexFor(entries))
  assert.deepEqual(errors, [])
  assert.equal(next, 3)
})

test('the index links each file, sorted by number, and escapes pipes in topics', () => {
  const entries = [file('0002-b.md', 'B | c'), file('0001-a.md', 'A, see [UX](../ux.md#x) and [web](https://e.org)')]
  const rendered = renderIndex(analyse(entries).decisions)
  assert.equal(
    rendered,
    [
      BEGIN,
      '',
      '| # | Topic |',
      '|---|---|',
      '| [1](decisions/0001-a.md) | A, see [UX](ux.md#x) and [web](https://e.org) |',
      '| [2](decisions/0002-b.md) | B \\| c |',
      '',
      END,
    ].join('\n'),
  )
})

test('a stale index fails and names the fix', () => {
  const entries = good()
  const stale = indexFor([entries[0]])
  const { errors, updated } = check(entries, stale)
  assert.equal(errors.length, 1)
  assert.match(errors[0], /docs\/decisions\.md is stale: run `node scripts\/decisions\.mjs`/)
  assert.equal(updated, indexFor(entries))
})

test('the text around the markers is kept', () => {
  const out = spliceIndex(`intro\n${BEGIN}\nold\n${END}\nnotes`, 'NEW')
  assert.equal(out, 'intro\nNEW\nnotes')
  assert.equal(spliceIndex('intro\nnotes', 'NEW'), null)
  assert.equal(spliceIndex(`${END}\n${BEGIN}`, 'NEW'), null)
})

test('missing markers and a missing index fail', () => {
  const entries = good()
  assert.match(check(entries, 'no markers').errors[0], /has lost its markers/)
  assert.match(check(entries, null).errors[0], /docs\/decisions\.md is missing/)
})

test('two files with one number fail, naming both and the next free number', () => {
  const entries = [...good(), file('0002-other.md')]
  const { errors, next } = check(entries, indexFor(entries))
  assert.equal(next, 3)
  assert.deepEqual(errors, [
    'decision 2 is taken by more than one file: docs/decisions/0002-other.md, docs/decisions/0002-two.md; renumber the newer one to 3 (file name and heading)',
  ])
})

test('a duplicate of a reservation says to delete the reservation', () => {
  const entries = [...good(), file('0002-reserved.md', 'Reserved for #1')]
  const { errors } = check(entries, indexFor(entries))
  assert.deepEqual(errors, [
    'decision 2 is taken by more than one file: docs/decisions/0002-reserved.md, docs/decisions/0002-two.md; delete the reservation (docs/decisions/0002-reserved.md)',
  ])
})

test('a gap fails, and a reservation fills it', () => {
  const gap = [file('0001-one.md'), file('0003-three.md')]
  const { errors, next } = check(gap, indexFor(gap))
  assert.equal(next, 4)
  assert.deepEqual(errors, [
    'decision 2 is missing: numbers run from 1 with no gaps; to hold a number for an open PR, add docs/decisions/0002-reserved.md',
  ])
  const held = [...gap, file('0002-reserved.md', 'Reserved for #9')]
  assert.deepEqual(check(held, indexFor(held)).errors, [])
})

test('a file name whose number disagrees with its heading fails', () => {
  const entries = [file('0001-one.md'), { name: '0002-two.md', text: '# 0003 · Two\n' }]
  const { errors } = check(entries, indexFor(entries))
  assert.deepEqual(errors, [
    'docs/decisions/0002-two.md: the file name says 0002 but the heading says 0003; make them agree',
  ])
})

test('a malformed heading fails', () => {
  for (const first of ['# 1 · One', '0001 · One', '# 0001 - One', '# 0001 · ', '## 0001 · One', '']) {
    const { errors } = analyse([{ name: '0001-one.md', text: `${first}\n\nbody\n` }])
    assert.deepEqual(errors, [
      `docs/decisions/0001-one.md: the first line must be \`# 0001 · Topic\`, found: ${JSON.stringify(first)}`,
    ])
  }
  assert.deepEqual(analyse([{ name: '0001-one.md', text: '# 0001 · One\r\nbody' }]).errors, [])
})

test('a badly named file fails', () => {
  for (const name of ['1-one.md', '0001_one.md', '0001-One.md', '0001-.md', '0001-one.txt', 'next-one.md']) {
    const { errors } = analyse([{ name, text: '# 0001 · One\n' }])
    assert.equal(errors.length, 1, name)
    assert.match(errors[0], /a decision file is named NNNN-slug\.md/)
  }
})

test('an empty set gives 1 as the next free number', () => {
  assert.deepEqual(analyse([]), { decisions: [], errors: [], next: 1 })
})

function repo(entries, indexText) {
  const root = mkdtempSync(path.join(tmpdir(), 'decisions-'))
  mkdirSync(path.join(root, 'docs/decisions'), { recursive: true })
  for (const { name, text } of entries) writeFileSync(path.join(root, 'docs/decisions', name), text)
  if (indexText !== undefined) writeFileSync(path.join(root, 'docs/decisions.md'), indexText)
  return root
}

function run(argv, root) {
  const out = []
  const err = []
  const code = main(argv, { root, log: (s) => out.push(s), error: (s) => err.push(s) })
  return { code, out: out.join('\n'), err: err.join('\n') }
}

test('main rewrites a stale index, then --check passes', () => {
  const entries = good()
  const root = repo(entries, indexFor([entries[0]]))
  try {
    let r = run(['--check'], root)
    assert.equal(r.code, 1)
    assert.match(r.err, /is stale/)
    assert.match(r.err, /The next free decision number is 3\./)
    r = run([], root)
    assert.equal(r.code, 0)
    assert.match(r.out, /index rewritten/)
    assert.equal(readFileSync(path.join(root, 'docs/decisions.md'), 'utf8'), indexFor(entries))
    r = run([], root)
    assert.match(r.out, /already up to date/)
    r = run(['--check'], root)
    assert.equal(r.code, 0)
    assert.match(r.out, /agree\. The next free decision number is 3\./)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('main refuses to write the index while a file is wrong', () => {
  const entries = [...good(), file('0002-dup.md')]
  const before = indexFor(good())
  const root = repo(entries, before)
  try {
    const r = run([], root)
    assert.equal(r.code, 1)
    assert.match(r.err, /decision 2 is taken by more than one file/)
    assert.equal(readFileSync(path.join(root, 'docs/decisions.md'), 'utf8'), before)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('main ignores subdirectories and rejects unknown arguments', () => {
  const entries = good()
  const root = repo(entries, indexFor(entries))
  try {
    mkdirSync(path.join(root, 'docs/decisions/sub'))
    assert.equal(run(['--check'], root).code, 0)
    const r = run(['--fix'], root)
    assert.equal(r.code, 2)
    assert.match(r.err, /unknown argument: --fix/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('main reports a missing index', () => {
  const root = repo(good())
  try {
    const r = run(['--check'], root)
    assert.equal(r.code, 1)
    assert.match(r.err, /docs\/decisions\.md is missing/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('main treats a missing docs/decisions/ as no decisions', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'decisions-'))
  try {
    mkdirSync(path.join(root, 'docs'))
    writeFileSync(path.join(root, 'docs/decisions.md'), `${BEGIN}\n${END}\n`)
    const r = run([], root)
    assert.equal(r.code, 0)
    assert.match(r.out, /The next free decision number is 1\./)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
