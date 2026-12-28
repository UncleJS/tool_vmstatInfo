// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isDamaged, NotReadyError, setAside, Store } from '../src/store.js';
import { HOST, run, sample, tempDir } from './helpers.js';

const T0 = 1_800_000_000_000;

test('stores and returns every column, gu included or missing', (t) => {
  const db = join(tempDir(t), 'a.db');
  const w = Store.openWriter(db);
  t.after(() => w.close());
  const a = sample(T0, { r: 5, in: 7, gu: 3, swpd: 99_999_999_999 });
  const b = sample(T0 + 1000, { gu: null });
  w.insert(a);
  w.insert(b);
  assert.deepEqual(w.samples(T0, T0 + 5000), [a, b]);
  assert.deepEqual(w.extent(T0 + 1000), { firstMs: T0, lastMs: T0 + 1000 });
  assert.deepEqual(w.extent(T0 + 999), { firstMs: T0, lastMs: T0 }, 'samples of the future do not count');
  assert.equal(w.extent(T0 - 1), null);
  assert.equal(w.host(), null);
  w.setHost(HOST, T0);
  w.setHost({ ...HOST, cores: 8 }, T0);
  assert.deepEqual(w.host(), { ...HOST, cores: 8 });
});

test('range ends are exact and the newest rows come last', (t) => {
  const w = Store.openWriter(join(tempDir(t), 'a.db'));
  t.after(() => w.close());
  run(T0, 10).forEach((s) => w.insert(s));
  assert.deepEqual(w.samples(T0 + 2000, T0 + 4000).map((s) => s.t - T0), [2000, 3000]);
  assert.deepEqual(w.lastSamples(T0 + 5000, 3).map((s) => s.t - T0), [3000, 4000, 5000]);
  assert.deepEqual(w.nextSamples(T0 + 5000, 2).map((s) => s.t - T0), [6000, 7000]);
});

test('series averages per slot, keeps the peak, and leaves gaps empty', (t) => {
  const w = Store.openWriter(join(tempDir(t), 'a.db'));
  t.after(() => w.close());
  run(T0, 10, (i) => ({ r: i, gu: null })).forEach((s) => w.insert(s));
  w.insert(sample(T0 + 39_999, { r: 7 }));
  w.insert(sample(T0 + 40_000, { r: 100 })); // just outside
  w.insert(sample(T0 - 1, { r: 100 })); // just before
  const s = w.series(T0, 5000, 8);
  assert.deepEqual(s.buckets.map((b) => b && [b.n, b.avg.r, b.max.r]),
    [[5, 2, 4], [5, 7, 9], null, null, null, null, null, [1, 7, 7]]);
  assert.equal(s.buckets[1]?.t, T0 + 5000);
  assert.equal(s.buckets[0]?.avg.gu, null);
  assert.equal(w.series(T0, 5000, 8, T0 + 1000).buckets[0]?.n, 2, 'nothing after the given moment');
});

test('peaks of sums are not sums of peaks', (t) => {
  const w = Store.openWriter(join(tempDir(t), 'a.db'));
  t.after(() => w.close());
  w.insert(sample(T0, { r: 2, b: 40, bi: 500, bo: 1, si: 9, so: 0, id: 10, wa: 80, st: 0 }));
  w.insert(sample(T0 + 1000, { r: 30, b: 0, bi: 1, bo: 300, si: 0, so: 7, id: 40, wa: 0, st: 5 }));
  assert.deepEqual(w.series(T0, 5000, 1).buckets[0]?.peak, { busy: 55, disk: 501, swap: 9, tasks: 42 });
});

test('baseline is the median, not the average', (t) => {
  const w = Store.openWriter(join(tempDir(t), 'a.db'));
  t.after(() => w.close());
  assert.equal(w.baseline(0, T0 * 2), null);
  run(T0, 101, (i) => ({ cs: i < 60 ? 1000 : 1_000_000, in: i })).forEach((s) => w.insert(s));
  assert.deepEqual(w.baseline(T0, T0 + 200_000), { samples: 101, cs: 1000, in: 50 });
});

test('expiry removes old rows and their space is used again', (t) => {
  const db = join(tempDir(t), 'a.db');
  const w = Store.openWriter(db);
  run(T0, 20_000).forEach((s) => w.insert(s));
  assert.equal(w.expire(T0 + 10_000_000, 6000), 6000);
  assert.equal(w.extent(T0 * 2)?.firstMs, T0 + 6_000_000, 'the oldest go first');
  assert.equal(w.expire(T0 + 10_000_000, 6000), 4000);
  assert.equal(w.extent(T0 * 2)?.firstMs, T0 + 10_000_000);
  w.expire(T0 + 20_000_000, 100_000);
  w.close();
  const size = statSync(db).size;
  const again = Store.openWriter(db);
  run(T0 + 20_000_000, 19_000).forEach((s) => again.insert(s));
  again.close();
  assert.ok(statSync(db).size <= size, 'the file did not grow');
});

test('a reader waits for the database instead of creating it', (t) => {
  const dir = tempDir(t);
  const db = join(dir, 'a.db');
  assert.throws(() => Store.openReader(db), NotReadyError);
  assert.equal(existsSync(db), false);
  writeFileSync(db, '');
  assert.throws(() => Store.openReader(db), NotReadyError);
});

test('a reader sees new rows while the writer runs, and cannot change anything', (t) => {
  const db = join(tempDir(t), 'a.db');
  const w = Store.openWriter(db);
  const r = Store.openReader(db);
  t.after(() => { r.close(); w.close(); });
  for (const s of run(T0, 50)) {
    w.insert(s);
    assert.equal(r.extent(T0 * 2)?.lastMs, s.t);
  }
  assert.throws(() => r.insert(sample(T0)), /readonly/);
  assert.throws(() => r.expire(T0 * 2, 1), /readonly/);
  assert.equal(w.samples(T0, T0 + 60_000).length, 50);
});

test('a reader opens the database after a clean stop of the writer', (t) => {
  const db = join(tempDir(t), 'a.db');
  const w = Store.openWriter(db);
  w.insert(sample(T0));
  w.close();
  assert.equal(existsSync(`${db}-wal`), false);
  const r = Store.openReader(db);
  assert.equal(r.samples(0, T0 * 2).length, 1);
  r.close();
});

test('nothing is lost when the writer is killed', async (t) => {
  const db = join(tempDir(t), 'a.db');
  const store = fileURLToPath(new URL('../src/store.js', import.meta.url));
  const helpers = fileURLToPath(new URL('./helpers.js', import.meta.url));
  const child = spawn(process.execPath, ['--input-type=module', '-e', `
    const { Store } = await import(${JSON.stringify(store)});
    const { run } = await import(${JSON.stringify(helpers)});
    const w = Store.openWriter(${JSON.stringify(db)});
    for (const s of run(${T0}, 100)) w.insert(s);
    console.log('ready');
    setInterval(() => {}, 1000);`], { stdio: ['ignore', 'pipe', 'inherit'] });
  await once(child.stdout, 'data');
  child.kill('SIGKILL');
  await once(child, 'close');
  assert.ok(existsSync(`${db}-wal`));
  const r = Store.openReader(db);
  assert.equal(r.samples(0, T0 * 2).length, 100);
  r.close();
  const w = Store.openWriter(db);
  w.insert(sample(T0 + 200_000));
  w.close();
});

test('a damaged database never gets the helper files of an earlier one', (t) => {
  const db = join(tempDir(t), 'a.db');
  for (const x of ['', '-wal', '-shm']) writeFileSync(db + x, 'first');
  assert.equal(setAside(db), `${db}.damaged`);
  assert.ok(existsSync(`${db}.damaged-wal`));
  writeFileSync(db, 'second');
  setAside(db);
  assert.equal(readFileSync(`${db}.damaged`, 'utf8'), 'second');
  assert.ok(!existsSync(`${db}.damaged-wal`) && !existsSync(`${db}.damaged-shm`));
});

test('refuses a database of another version', (t) => {
  const db = join(tempDir(t), 'a.db');
  Store.openWriter(db).close();
  const raw = new DatabaseSync(db);
  raw.exec('PRAGMA user_version = 99');
  raw.close();
  assert.throws(() => Store.openReader(db), /schema version 99/);
  assert.throws(() => Store.openWriter(db), (e) => /schema version 99/.test((e as Error).message) && !isDamaged(e));
});
