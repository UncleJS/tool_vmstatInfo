// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { axis, spark, stack, type Row } from '../src/ui/chart.js';
import { count, cut, kib, niceKib, niceMax, wrap } from '../src/ui/format.js';

const text = (rows: Row[]): string[] => rows.map((r) => r.map((p) => p.s).join(''));
const base = { colors: ['A', 'B', 'C'], grid: 'g', referenceColor: 'ref' };

test('columns are as high as their value', () => {
  const rows = stack({ ...base, columns: [[0], [50], [100], [25], [1000]], max: 100, height: 2 });
  assert.deepEqual(text(rows), ['  █ █', ' ██▄█']);
});

test('two series share a cell: the lower one in front of the upper one', () => {
  const [row] = stack({ ...base, columns: [[50, 50]], max: 100, height: 1 });
  assert.deepEqual(row, [{ s: '▄', fg: 'A', bg: 'B' }]);
});

test('a tiny value is still visible, zero is empty, a gap is a dot', () => {
  const rows = stack({ ...base, columns: [[0, 0.01], [0, 0], null], max: 100, height: 2 });
  assert.deepEqual(text(rows), ['   ', '▁ ·']);
  assert.equal(rows[1]?.[0]?.fg, 'B');
});

test('three parts in one cell keep the total height', () => {
  const cellOf = (...column: number[]) => stack({ ...base, columns: [column], max: 100, height: 1 })[0]?.[0];
  assert.deepEqual(cellOf(40, 10, 50), { s: '▃', fg: 'A', bg: 'C' });
  assert.deepEqual(cellOf(50, 25), { s: '▆', fg: 'A', bg: undefined }, 'the empty part stays');
  assert.deepEqual(cellOf(13, 38, 13), { s: '▅', fg: 'B', bg: undefined });
});

test('the reference line is behind the columns', () => {
  const rows = stack({ ...base, columns: [[0], [90]], max: 100, height: 4, reference: 50 });
  assert.deepEqual(text(rows), [' ▅', '╌█', ' █', ' █']);
});

test('axis labels sit at their values', () => {
  assert.deepEqual(axis([{ value: 0, label: '0' }, { value: 50, label: '50' }, { value: 100, label: '100%' }], 100, 4, 4),
    ['100%', '  50', '    ', '   0']);
  assert.deepEqual(axis([{ value: 12, label: '12' }, { value: 0, label: '0' }, { value: 100, label: '100' }], 100, 4, 4),
    [' 100', '    ', '    ', '   0'], 'the ends of the scale win');
});

test('sparkline', () => {
  assert.deepEqual(text([spark([null, 0, 1, 50, 100, 200], 100, 'A', 'g')]), [' ▁▁▄██']);
});

test('numbers', () => {
  assert.deepEqual([0, 512, 1023, 1024, 1536, 10 * 1024, 1024 * 1024, 28.5 * 1024 * 1024, 1024 ** 3, 2.5 * 1024 ** 3].map(kib),
    ['0K', '512K', '1023K', '1M', '1.5M', '10M', '1G', '29G', '1T', '2.5T']);
  assert.deepEqual([0, 999, 1000, 9960, 12_345, 999_600].map(count), ['0', '999', '1k', '10k', '12k', '1M']);
  assert.deepEqual([0, 1, 1.1, 3, 6, 1000, 1001].map(niceMax), [1, 1, 2, 5, 10, 1000, 2000]);
  assert.deepEqual([0, 30, 1000, 1024, 3000, 600 * 1024].map(niceKib),
    [10, 50, 1000, 1024, 5120, 1000 * 1024]);
});

test('texts are cut and wrapped to the width', () => {
  assert.equal(cut('abcdef', 4), 'abc…');
  assert.equal(cut('abc', 4), 'abc');
  assert.equal(cut('abc', 0), '');
  assert.deepEqual(wrap('one two three waytoolongword', 8), ['one two', 'three', 'waytool…']);
  assert.deepEqual(wrap('', 8), []);
});
