// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { VmstatParser } from '../src/parser.js';

const GROUPS = '--procs-- -----------------------memory---------------------- ---swap-- -----io---- -system-- ----------cpu----------';
const NEW = '   r    b         swpd         free         buff        cache   si   so    bi    bo   in   cs  us  sy  id  wa  st  gu';
const OLD = ' r  b   swpd   free   buff  cache   si   so    bi    bo   in   cs us sy id wa st';

test('reads vmstat 4 output with guest time', () => {
  const p = new VmstatParser();
  assert.equal(p.parse(GROUPS), null);
  assert.equal(p.parse(NEW), null);
  const v = p.parse('   2    1         5700      4138656         7516     21097536    3    4     8     5 6826 6605  11   2  80   6   1   7');
  assert.deepEqual(v, {
    r: 2, b: 1, swpd: 5700, free: 4138656, buff: 7516, cache: 21097536, si: 3, so: 4, bi: 8, bo: 5,
    in: 6826, cs: 6605, us: 11, sy: 2, id: 80, wa: 6, st: 1, gu: 7,
  });
  assert.equal(p.skipped, 0);
});

test('reads vmstat 3 output, where gu does not exist', () => {
  const p = new VmstatParser();
  p.parse(OLD);
  const v = p.parse(' 1  0      0 2896876   7516 22114084    0    2    41   261  965    1  1  0 99  0  0');
  assert.equal(v?.id, 99);
  assert.equal(v?.gu, null);
});

test('values wider than their column still parse', () => {
  const p = new VmstatParser();
  p.parse(OLD);
  const v = p.parse('123 45 99999999999 2896876 7516 22114084 1000000 2000000 41000000 26100000 9650000 10000000 1 0 99 0 0');
  assert.equal(v?.swpd, 99999999999);
  assert.equal(v?.bi, 41000000);
});

test('follows a header with another order', () => {
  const p = new VmstatParser();
  p.parse('b r swpd free buff cache si so bi bo in cs us sy id wa st');
  assert.equal(p.parse('7 3 0 0 0 0 0 0 0 0 0 0 0 0 100 0 0')?.r, 3);
});

test('skips and counts broken lines', () => {
  const p = new VmstatParser();
  assert.equal(p.parse('1 0 0 1 1 1 0 0 0 0 0 0 0 0 100 0 0'), null, 'data before any header');
  p.parse(OLD);
  for (const bad of ['1 0 0', '1 0 0 1 1 1 0 0 0 0 0 0 0 0 1x0 0 0', '1 0 0 1 1 1 0 0 0 0 0 0 0 0 -5 0 0', 'vmstat: something went wrong']) {
    assert.equal(p.parse(bad), null, bad);
  }
  assert.equal(p.skipped, 5);
  assert.equal(p.parse(''), null);
  assert.equal(p.skipped, 5);
});

test('says which column is missing (vmstat -a)', () => {
  const p = new VmstatParser();
  assert.throws(() => p.parse('r b swpd free inact active si so bi bo in cs us sy id wa st gu'), /no "buff" column/);
});
