// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, copyFileSync, existsSync, fstatSync, openSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readHost, record, sampleTimes } from '../src/recorder.js';
import { Store } from '../src/store.js';
import { sample, tempDir } from './helpers.js';

const quiet = (): void => {};
const CLI = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const DAY = 86_400_000;
const HEADER = 'r b swpd free buff cache si so bi bo in cs us sy id wa st gu';
const line = (r: number): string => `${r} 0 0 5000 10 9000 0 0 0 0 100 200 5 2 93 0 0 0`;
/** A program in place of vmstat. */
const fake = (script: string): [string, ...string[]] => ['sh', '-c', `echo '${HEADER}'; ${script}`];

test('records the real vmstat, deletes old rows, and stops on SIGTERM', async (t) => {
  const db = join(tempDir(t), 'a.db');
  const before = Store.openWriter(db);
  before.insert(sample(Date.now() - 9 * DAY));
  before.close();
  const done = record({ dbPath: db, keepDays: 7, log: quiet, firstExpiryMs: 500 });
  setTimeout(() => process.emit('SIGTERM'), 3500);
  assert.equal(await done, 0);
  const r = Store.openReader(db);
  const rows = r.samples(0, Date.now() + 1000);
  assert.ok(rows.length >= 2 && rows.length <= 4, `${rows.length} rows`);
  assert.ok(rows.every((x) => Date.now() - x.t < 5000), 'stored with the time of now');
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

test('lines that arrive together get their own times, one second apart', () => {
  assert.deepEqual(sampleTimes(1, 10_000, 9000), [10_000]);
  assert.deepEqual(sampleTimes(4, 10_000, 5000), [7000, 8000, 9000, 10_000]);
  assert.deepEqual(sampleTimes(3, 10_000, 9500), [9501, 9502, 10_000], 'never before the last one');
  assert.deepEqual(sampleTimes(1, 10_000, 10_000), [10_001], 'never the same time twice');
  assert.deepEqual(sampleTimes(1, 10_000, 5_000_000), [10_000], 'the clock was set back');
});

test('a burst after a blocked disk is stored completely', async (t) => {
  const db = join(tempDir(t), 'a.db');
  const lines = [1, 2, 3, 4, 5].map(line).join('\n');
  const done = record({ dbPath: db, keepDays: 7, log: quiet, command: fake(`echo '${lines}'; exec sleep 60`) });
  setTimeout(() => process.emit('SIGTERM'), 700);
  assert.equal(await done, 0);
  const r = Store.openReader(db);
  const rows = r.samples(0, Date.now() + 1000);
  r.close();
  assert.deepEqual(rows.map((x) => x.r), [1, 2, 3, 4, 5]);
  assert.deepEqual(rows.slice(1).map((x, i) => x.t - (rows[i]?.t ?? 0)), [1000, 1000, 1000, 1000]);
});

test('a silent vmstat, or one that prints something else, ends the recording soon', async (t) => {
  const dir = tempDir(t);
  for (const [script, why] of [
    ['trap "" TERM; while :; do sleep 0.2; done', /no usable output/],
    ['while :; do echo what is this; sleep 0.1; done', /cannot use this line of sh: what is this[^]*no usable output/],
  ] as const) {
    const lines: string[] = [];
    const begin = Date.now();
    assert.equal(await record({
      dbPath: join(dir, 'a.db'), keepDays: 7, silenceMs: 600, command: fake(script), log: (l) => void lines.push(l),
    }), 1);
    assert.ok(Date.now() - begin < 2000);
    assert.match(lines.join('\n'), why);
    assert.ok(lines.length <= 4, 'the log is not flooded');
  }
});

test('stopping does not wait for a vmstat that ignores it', async (t) => {
  const done = record({
    dbPath: join(tempDir(t), 'a.db'), keepDays: 7, log: quiet, graceMs: 300,
    command: fake('trap "" TERM; while :; do sleep 0.2; done'),
  });
  const begin = Date.now();
  setTimeout(() => process.emit('SIGTERM'), 200);
  assert.equal(await done, 0);
  assert.ok(Date.now() - begin < 1500);
});

test('a sample that cannot be stored ends the recording with an error', async (t) => {
  const db = join(tempDir(t), 'a.db');
  const lines: string[] = [];
  const done = record({
    dbPath: db, keepDays: 7, log: (l) => void lines.push(l), command: fake(`sleep 0.5; echo '${line(1)}'; exec sleep 60`),
  });
  const other = new DatabaseSync(db);
  other.exec('DROP TABLE samples');
  other.close();
  assert.equal(await done, 1);
  assert.match(lines.join('\n'), /cannot store a sample: no such table/);
});

test('a damaged database is kept under another name, and the next start records again', async (t) => {
  const db = join(tempDir(t), 'a.db');
  writeFileSync(db, 'this is no database '.repeat(1000));
  const lines: string[] = [];
  const log = (l: string): void => void lines.push(l);
  assert.equal(await record({ dbPath: db, keepDays: 7, log }), 1);
  assert.match(lines.join('\n'), /damaged database is now .*a\.db\.damaged/);
  assert.ok(existsSync(`${db}.damaged`) && !existsSync(db));
  const done = record({ dbPath: db, keepDays: 7, log, command: fake('exec sleep 60') });
  setTimeout(() => process.emit('SIGTERM'), 200);
  assert.equal(await done, 0);
});

test('a slow but steady vmstat is not mistaken for a silent one', async (t) => {
  const done = record({
    dbPath: join(tempDir(t), 'a.db'), keepDays: 7, log: quiet, silenceMs: 1000,
    command: fake(`while :; do echo '${line(1)}'; sleep 0.2; done`),
  });
  setTimeout(() => process.emit('SIGTERM'), 2500);
  assert.equal(await done, 0);
});

test('damage that shows up while recording is set aside too', async (t) => {
  const db = join(tempDir(t), 'a.db');
  const w = Store.openWriter(db);
  w.insert(sample(Date.now() - 1000));
  for (let i = 0; i < 5000; i++) w.insert(sample(Date.now() - 9 * DAY + i));
  w.close();
  const f = openSync(db, 'r+');
  const { size } = fstatSync(f);
  // Everything but the first pages, which hold the schema and the root of the table.
  writeSync(f, Buffer.alloc(size - 16_384, 0xa5), 0, size - 16_384, 16_384);
  closeSync(f);
  copyFileSync(db, `${db}2`);
  const real = spawnSync(process.execPath, [CLI, 'record'], { env: { ...process.env, VMSTATINFO_DB: `${db}2` }, timeout: 5000 });
  assert.equal(real.status, 1, 'the real program ends');
  const lines: string[] = [];
  assert.equal(await record({
    dbPath: db, keepDays: 7, log: (l) => void lines.push(l), firstExpiryMs: 100, command: fake('exec sleep 60'),
  }), 1);
  assert.match(lines.join('\n'), /damaged database is now/);
  assert.ok(existsSync(`${db}.damaged`) && !existsSync(db));
});

test('old samples are deleted at once when the clock looks right', async (t) => {
  const db = join(tempDir(t), 'a.db');
  const w = Store.openWriter(db);
  w.insert(sample(Date.now() - 9 * DAY));
  w.insert(sample(Date.now() - 60_000));
  w.close();
  const lines: string[] = [];
  const done = record({ dbPath: db, keepDays: 7, log: (l) => void lines.push(l), command: fake('exec sleep 60') });
  setTimeout(() => process.emit('SIGTERM'), 400);
  assert.equal(await done, 0);
  assert.match(lines.join('\n'), /deleted 1 samples/);
});

test('old samples are deleted every hour, also when there are many', async (t) => {
  const db = join(tempDir(t), 'a.db');
  const w = Store.openWriter(db);
  for (let i = 0; i < 10_500; i++) w.insert(sample(Date.now() - 9 * DAY + i));
  w.insert(sample(Date.now() - 6 * DAY));
  w.close();
  t.mock.timers.enable({ apis: ['setInterval'] });
  const lines: string[] = [];
  const done = record({ dbPath: db, keepDays: 7, log: (l) => void lines.push(l), command: fake('exec sleep 60') });
  t.mock.timers.tick(3_600_000);
  setTimeout(() => process.emit('SIGTERM'), 800);
  assert.equal(await done, 0);
  assert.match(lines.join('\n'), /deleted 10500 samples/);
  const r = Store.openReader(db);
  assert.equal(r.samples(0, Date.now()).length, 1);
  r.close();
});

test('the real program: exit code, log and settings', async (t) => {
  const env = { ...process.env, VMSTATINFO_DB: join(tempDir(t), 'a.db') };
  const child = spawn(process.execPath, [CLI, 'record'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  let out = '';
  child.stdout.on('data', (d) => (out += d));
  await once(child.stdout, 'data');
  child.kill('SIGTERM');
  assert.deepEqual(await once(child, 'close'), [0, null]);
  assert.match(out, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d UTC {2}recording to .*keeping 7 days\n.* stopped\n$/);
  for (const days of ['0', '1.5', '366', 'week']) {
    const r = spawnSync(process.execPath, [CLI, 'record'], { env: { ...env, VMSTATINFO_KEEP_DAYS: days }, encoding: 'utf8' });
    assert.equal(r.status, 2, days);
    assert.match(r.stderr, /1 to 365/);
  }
});
