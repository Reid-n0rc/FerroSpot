// Unit tests for dmr-id-countries.mjs (`node --test scripts/`).
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { countries, fields, main, render } from './dmr-id-countries.mjs'

const rows = (n, id, country) => Array.from({ length: n }, (_, i) => `${id + i},N0CALL,A,,"Town, X",,${country}`)
const csv = [
  'RADIO_ID,CALLSIGN,FIRST_NAME,LAST_NAME,CITY,STATE,COUNTRY',
  ...rows(20, 3100000, 'United States'),
  ...rows(1, 3109000, 'Puerto Rico'), // 20 of 21 is 95.2 %: listed
  ...rows(5, 3400000, 'Martinique'),
  ...rows(5, 3409000, 'Guadeloupe'), // mixed: left out
  ...rows(4, 2130000, 'Andorra'), // too few: left out
  ...rows(3, 31000, 'United States'), // not 7 digits: ignored
  '2340001,M0ABC,B,,London,,',
  '',
].join('\r\n')

test('a quoted field keeps its comma', () => {
  assert.deepEqual(fields('1,"a, b",c'), ['1', 'a, b', 'c'])
})

test('only clear prefixes with enough IDs are listed', () => {
  const { table, ids } = countries(csv)
  assert.deepEqual(table, [['310', 'United States']])
  assert.equal(ids, 35)
})

test('the file names its source and date', () => {
  const text = render(countries(csv), '2026-12-22')
  assert.match(text, /Source: https:\/\/radioid\.net\/static\/user\.csv, read 2026-12-22 \(35 /)
  assert.ok(text.endsWith('\n310\tUnited States\n'))
  assert.throws(() => render(countries(csv), '22.12.2026'), /YYYY-MM-DD/)
})

test('a file without the columns or arguments is refused', () => {
  assert.throws(() => countries('A,B\n1,2'), /COUNTRY/)
  assert.throws(() => main([]), /usage/)
})

test('main reads the file and writes the table', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dmr-id-'))
  const file = join(dir, 'user.csv')
  writeFileSync(file, csv)
  let text = ''
  main([file, '2026-12-22'], { write: (s) => (text += s) })
  assert.match(text, /\n310\tUnited States\n$/)
})
