// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Proc } from '../src/procs.js';
import type { Finding, FindingId } from '../src/types.js';
import { processTable, suspects } from '../src/ui/processes.js';
import { DARK } from '../src/ui/theme.js';

const proc = (pid: number, name: string, cpu: number, rssKiB: number, state = 'S'): Proc =>
  ({ pid, name, cpu, rssKiB, state, command: '' });
const finding = (id: FindingId): Finding =>
  ({ id, severity: 'warning', title: '', evidence: '', meaning: '', check: '', columns: [] });

const PROCS = [
  proc(1, 'cc1', 60, 100 * 1024), proc(2, 'cc1', 60, 100 * 1024), proc(3, 'node', 90, 900 * 1024),
  proc(4, 'dd', 2, 1024, 'D'), proc(5, 'idle', 0, 0),
];

test('processes with one name are added up, so many small ones are not missed', () => {
  assert.equal(suspects(finding('cpu-overloaded'), PROCS), 'Busiest now: cc1 (2) 120%, node 90%');
  assert.equal(suspects(finding('memory-low'), PROCS), 'Biggest now: node 900M, cc1 (2) 200M, dd 1M');
  assert.equal(suspects(finding('disk-wait'), PROCS), 'Waiting for disk now: dd');
});

test('nothing is named when nothing fits', () => {
  assert.equal(suspects(finding('cpu-overloaded'), [proc(1, 'a', 1, 1)]), '');
  assert.equal(suspects(finding('disk-wait'), [proc(1, 'a', 1, 1)]), '');
  assert.equal(suspects(finding('steal'), PROCS), '');
  assert.equal(suspects(finding('memory-low'), []), '');
});

test('the table shows the top rows that fit', () => {
  const rows = processTable(PROCS, 'cpu', (p) => ({ ...p, command: `run ${p.name}` }), DARK, 40, 4);
  const text = rows.map((r) => r.map((p) => p.s).join(''));
  assert.equal(rows.length, 4);
  assert.match(text[2] as string, /^ +3 +90 +900M S run node$/);
  assert.match(text[3] as string, /^ +1 +60 +100M S run cc1$/);
});
