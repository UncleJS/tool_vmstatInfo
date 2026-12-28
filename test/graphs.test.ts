// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Finding, Host, Sample, Series } from '../src/types.js';
import type { Row } from '../src/ui/chart.js';
import { AXIS, cpuGraph, ioGraph, memoryGraph, queueGraph, timeAxis } from '../src/ui/graphs.js';
import { findingRows, layout } from '../src/ui/screens.js';
import { DARK } from '../src/ui/theme.js';
import { GIB, HOST, sample } from './helpers.js';

const WIDTH = 39; // half of an 80 column screen
const SLOTS = WIDTH - AXIS;
const text = (rows: Row[]): string[] => rows.map((r) => r.map((p) => p.s).join(''));
function series(over: (i: number) => Partial<Sample>, slots = SLOTS): Series {
  const buckets = Array.from({ length: slots }, (_, i) => {
    const s = sample(i * 5000, over(i));
    const peak = { busy: 100 - s.id - s.wa - s.st, disk: s.bi + s.bo, swap: s.si + s.so, tasks: s.r + s.b };
    return { t: s.t, n: 5, avg: s, max: s, peak };
  });
  return { fromMs: 0, bucketMs: 5000, buckets };
}
const fits = (rows: Row[], width = WIDTH): void =>
  text(rows).forEach((l) => assert.ok(l.length <= width, `${l.length} characters: ${l}`));

test('swapping is drawn below the disk traffic of the same moment', () => {
  const rows = ioGraph(series((i) => (i === 20 ? { si: 900, bi: 900, bo: 0 } : { bo: 0 })), null, DARK, WIDTH, 6);
  fits(rows);
  const lines = text(rows);
  assert.equal(lines[2]?.indexOf('█'), AXIS + 20);
  assert.equal(lines.at(-1)?.indexOf('█'), AXIS + 20);
  assert.match(lines.at(-1) ?? '', /peak 900K\/s/);
});

test('the swap peak is left out when it would hide something', () => {
  const rows = ioGraph(series((i) => (i % 5 === 0 ? { so: 900 } : {})), null, DARK, WIDTH, 6);
  assert.equal(text(rows).at(-1), `swap  ${'█▁▁▁▁'.repeat(7).slice(0, SLOTS)}`);
});

test('tasks: the scale keeps its ends, and the peak counts blocked tasks', () => {
  const at = (r: number, b: number, host: Host = HOST): string[] =>
    text(queueGraph(series(() => ({ r, b })), null, host, DARK, 58, 4));
  assert.deepEqual(at(1, 0).slice(1).map((l) => l.slice(0, AXIS).trim()), ['18', '', '0']);
  assert.deepEqual(at(60, 0).slice(1).map((l) => l.slice(0, AXIS).trim()), ['100', '', '0']);
  assert.match(at(2, 40)[0] ?? '', /peak 42, 12 cores/);
  assert.equal(at(1, 0, { ...HOST, cores: 1 })[1]?.slice(0, AXIS).trim(), '2');
});

test('labels keep their unit', () => {
  const big = { ...HOST, memTotalKiB: 1024 * GIB };
  assert.match(text(memoryGraph(series(() => ({})), null, big, DARK, WIDTH, 9))[1] ?? '', /^ {3}1T /);
  assert.match(text(ioGraph(series(() => ({ bi: 900 * 1024 })), null, DARK, WIDTH, 9))[1] ?? '', /^1000M /);
});

test('the CPU title names every colour at 80 columns', () => {
  const s = sample(0, { us: 20, sy: 10, wa: 5, st: 3, id: 62, gu: 0 });
  const four = cpuGraph(series(() => s), s, DARK, WIDTH, 5);
  fits(four);
  assert.equal(text(four)[0], 'CPU 30% ■ us 20 ■ sy 10 ■ wa 5 ■ st 3');
  const all = { ...s, gu: 2 };
  const five = cpuGraph(series(() => all), all, DARK, WIDTH, 5);
  fits(five);
  assert.equal(text(five)[0], 'CPU 30% ■ us ■ sy ■ wa ■ st ■ gu');
});

test('a screen with more columns than slots is filled', () => {
  const rows = text(cpuGraph(series(() => ({ us: 100, sy: 0, id: 0 }), 100), null, DARK, 160, 3));
  assert.equal(rows[1], `${'100%'.padStart(AXIS - 1)} ${'█'.repeat(160 - AXIS)}`);
});

test('the time on the right is never in the future', () => {
  const s = series(() => ({}));
  const last = (untilMs: number): string => text([timeAxis(s, untilMs, DARK, WIDTH)])[0]?.slice(-5) ?? '';
  assert.equal(last(SLOTS * 5000 - 4000), '02:41');
  assert.equal(last(1e12), '02:45');
});

test('a bigger window never makes a graph smaller, and everything fits', () => {
  for (const width of [80, 120, 200]) {
    let before = 0;
    for (let height = 21; height < 200; height++) {
      const l = layout(width, height);
      assert.ok(l.graphHeight >= before, `graphs shrink at ${height}`);
      assert.ok(l.graphHeight >= 4 && l.raw >= 4 && l.list >= 5);
      assert.equal(1 + l.raw + l.list + 2 * l.graphHeight, height);
      before = l.graphHeight;
    }
  }
});

test('an explanation that does not fit ends with dots', () => {
  const f: Finding = {
    id: 'cpu-busy', severity: 'warning', title: 'Title', evidence: 'proof', columns: [],
    meaning: 'one two three four five six seven eight nine ten', check: 'look',
  };
  const lines = (height: number): string[] => text(findingRows([f], [], DARK, 20, height));
  assert.deepEqual(lines(2), ['▲ Title  proof', '  one two three fou…']);
  assert.ok(!lines(20).join().includes('…'));
});
