// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { formatDuration, formatUtc } from '../src/timefmt.js';

const MODULE = fileURLToPath(new URL('../src/timefmt.js', import.meta.url));

function local(tz: string, iso: string): string {
  return execFileSync(process.execPath, ['--input-type=module', '-e',
    `const m = await import(${JSON.stringify(MODULE)}); process.stdout.write(m.formatDateTime(Date.parse(${JSON.stringify(iso)})));`,
  ], { env: { ...process.env, TZ: tz, LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' }, encoding: 'utf8' });
}

test('local times are yyyy-MM-dd HH:mm:ss in every zone', () => {
  assert.equal(local('Africa/Johannesburg', '2026-12-28T22:05:09Z'), '2026-12-29 00:05:09');
  assert.equal(local('America/New_York', '2026-07-01T17:05:09Z'), '2026-07-01 13:05:09');
  assert.equal(local('Asia/Kathmandu', '2026-01-01T00:00:00Z'), '2026-01-01 05:45:00');
  assert.equal(local('UTC', '2026-01-01T00:00:00Z'), '2026-01-01 00:00:00');
});

test('log times are UTC and say so', () => {
  assert.equal(formatUtc(Date.UTC(2026, 10, 8, 14, 5, 9, 123)), '2026-11-08 14:05:09 UTC');
});

test('durations', () => {
  const s = 1000;
  for (const [ms, text] of [[0, '0 s'], [59 * s, '59 s'], [60 * s, '1 min'], [3600 * s, '1 h'], [3900 * s, '1 h 05 min'],
    [86400 * s, '1 d'], [100 * 3600 * s, '4 d 4 h'], [-5, '0 s']] as const) {
    assert.equal(formatDuration(ms), text);
  }
});
