// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { readHost, record } from '../src/recorder.js';
import { Store } from '../src/store.js';
import { sample, tempDir } from './helpers.js';

const quiet = (): void => {};

test('records the real vmstat, deletes old rows, and stops on SIGTERM', async (t) => {
  const db = join(tempDir(t), 'a.db');
  const before = Store.openWriter(db);
  before.insert(sample(Date.now() - 9 * 86_400_000));
  before.close();
  const done = record({ dbPath: db, keepDays: 7, log: quiet });
  setTimeout(() => process.emit('SIGTERM'), 3500);
  assert.equal(await done, 0);
  const r = Store.openReader(db);
  const rows = r.samples(0, Date.now() + 1000);
  assert.ok(rows.length >= 2 && rows.length <= 4, `${rows.length} rows`);
  assert.ok(rows.every((x) => x.free > 0 && x.us + x.sy + x.id + x.wa + x.st + (x.gu ?? 0) >= 95));
  assert.ok((r.host()?.cores ?? 0) >= 1);
  assert.ok((r.host()?.memTotalKiB ?? 0) > 0);
  r.close();
});

test('ends with an error when vmstat ends, is missing, or prints something else', async (t) => {
  const dir = tempDir(t);
  const lines: string[] = [];
  const log = (l: string): void => void lines.push(l);
  assert.equal(await record({ dbPath: join(dir, 'a.db'), keepDays: 7, command: ['sh', '-c', 'exit 3'], log }), 1);
  assert.match(lines.join('\n'), /ended with code 3/);
  assert.equal(await record({ dbPath: join(dir, 'b.db'), keepDays: 7, command: ['/no/such/vmstat'], log }), 1);
  assert.match(lines.join('\n'), /cannot run/);
  assert.equal(await record({
    dbPath: join(dir, 'c.db'), keepDays: 7, command: ['sh', '-c', 'echo r b id; exec sleep 60'], log }), 1);
  assert.match(lines.join('\n'), /no "swpd" column/);
});

test('reads cores and memory of the host', () => {
  const files: Record<string, string> = {
    '/proc/meminfo': 'MemTotal:       29236060 kB\nMemFree: 1 kB\nSwapTotal:      14815228 kB\n',
    '/proc/stat': 'cpu  1 2 3\ncpu0 1 2 3\ncpu1 1 2 3\nintr 5\n',
  };
  assert.deepEqual(readHost((p) => files[p] as string), { cores: 2, memTotalKiB: 29236060, swapTotalKiB: 14815228 });
});
