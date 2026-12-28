// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { Model, type View } from '../src/model.js';
import { Store } from '../src/store.js';
import type { Sample } from '../src/types.js';
import { GIB, HOST, run, tempDir } from './helpers.js';

const MIN = 60_000;
const T0 = Date.UTC(2026, 11, 28, 10, 0, 0);
const view = (over: Partial<View> = {}): View => ({ windowMs: 15 * MIN, endMs: null, slots: 50, rawRows: 20, ...over });

function fill(db: string, seconds: number, overload: [number, number]): void {
  const w = Store.openWriter(db);
  w.setHost(HOST, T0);
  run(T0, seconds, (i) => (i >= overload[0] && i < overload[1] ? { r: 30, us: 95, sy: 5, id: 0 } : {})).forEach((s) => w.insert(s));
  w.close();
}

test('waits for the recorder, then shows data without a restart', (t) => {
  const db = join(tempDir(t), 'a.db');
  const m = new Model(db);
  t.after(() => m.close());
  assert.equal(m.poll(view(), T0).state, 'waiting');
  Store.openWriter(db).close();
  assert.equal(m.poll(view(), T0).state, 'waiting');
  fill(db, 100, [0, 0]);
  const s = m.poll(view(), T0 + 99_500);
  assert.equal(s.state, 'ok');
  assert.equal(s.stale, false);
  assert.equal(s.raw.length, 20);
  assert.equal(s.current?.t, T0 + 99_000);
});

test('live view: findings, and the graph ends now', (t) => {
  const db = join(tempDir(t), 'a.db');
  fill(db, 1200, [1100, 1200]);
  const m = new Model(db);
  t.after(() => m.close());
  const now = T0 + 1_199_500;
  const s = m.poll(view(), now);
  assert.equal(s.series.buckets.length, 50);
  assert.ok(s.series.buckets.every((b) => b !== null));
  const end = s.series.fromMs + s.series.bucketMs * 50;
  assert.ok(end > now && end - now <= s.series.bucketMs);
  assert.equal(s.findings[0]?.id, 'cpu-overloaded');
  assert.equal(s.findings[0]?.severity, 'critical');
  assert.equal(s.headline.severity, 'critical');
  // A slot that begins right now must not look like a gap.
  const edge = Math.ceil(now / s.series.bucketMs) * s.series.bucketMs;
  assert.ok(m.poll(view(), Math.max(now, edge + 10)).series.buckets.at(-1) !== null);
});

test('a stopped recorder is reported, not analysed', (t) => {
  const db = join(tempDir(t), 'a.db');
  fill(db, 600, [0, 600]);
  const m = new Model(db);
  t.after(() => m.close());
  const s = m.poll(view(), T0 + 645_000);
  assert.equal(s.stale, true);
  assert.equal(s.current, null);
  assert.deepEqual(s.findings, []);
  assert.match(s.headline.text, /No new data for 46 s/);
});

test('looking back shows that moment, and a moment without data says so', (t) => {
  const db = join(tempDir(t), 'a.db');
  fill(db, 1200, [300, 420]);
  const m = new Model(db);
  t.after(() => m.close());
  const now = T0 + 1_199_500;
  assert.equal(m.poll(view({ endMs: T0 + 410_000 }), now).findings[0]?.id, 'cpu-overloaded');
  assert.ok(!m.poll(view({ endMs: T0 + 800_000 }), now).findings.some((f) => f.id === 'cpu-overloaded'));
  assert.match(m.poll(view({ endMs: T0 - 60_000 }), now).headline.text, /Nothing was recorded/);
});

test('past events are found, in steps that keep the screen quick', (t) => {
  const db = join(tempDir(t), 'a.db');
  fill(db, 5 * 3600, [3600, 3600 + 600]);
  const m = new Model(db);
  t.after(() => m.close());
  const now = T0 + 5 * 3600_000 - 500;
  const first = m.poll(view(), now);
  assert.ok(first.eventsProgress > 0.5 && first.eventsProgress < 1);
  const s = m.poll(view(), now);
  assert.equal(s.eventsProgress, 1);
  const e = s.events.find((x) => x.id === 'cpu-overloaded');
  assert.equal(e?.startMs, T0 + 3600_000);
  assert.equal(e?.endMs, T0 + 4200_000);
  const again = m.poll(view(), now);
  assert.equal(again.events.length, s.events.length);
});

test('steps through samples in both directions', (t) => {
  const db = join(tempDir(t), 'a.db');
  fill(db, 100, [0, 0]);
  const m = new Model(db);
  t.after(() => m.close());
  m.poll(view(), T0 + 99_000);
  assert.equal(m.step(T0 + 50_000, -1), T0 + 49_000);
  assert.equal(m.step(T0 + 50_000, 10), T0 + 60_000);
  assert.equal(m.step(T0 + 2_000, -10), T0);
  assert.equal(m.step(T0 + 99_000, 1), null);
});

function add(db: string, samples: Sample[]): void {
  const w = Store.openWriter(db);
  w.setHost(HOST, T0);
  samples.forEach((s) => w.insert(s));
  w.close();
}
function model(t: { after: (f: () => void) => void }, db: string): Model {
  const m = new Model(db);
  t.after(() => m.close());
  return m;
}

test('the graphs show exactly the chosen time, on a wide screen too', (t) => {
  const db = join(tempDir(t), 'a.db');
  fill(db, 1200, [0, 0]);
  const m = model(t, db);
  for (const slots of [34, 94, 144, 500]) {
    const { series } = m.poll(view({ windowMs: 5 * MIN, slots }), T0 + 1_199_500);
    const span = series.bucketMs * series.buckets.length;
    assert.ok(span >= 5 * MIN && span < 5 * MIN + series.bucketMs, `${span} ms with ${slots} slots`);
    assert.ok(series.buckets.every((b) => b !== null));
  }
});

test('looking back shows nothing that came later', (t) => {
  const db = join(tempDir(t), 'a.db');
  fill(db, 1200, [601, 1200]);
  const m = model(t, db);
  const s = m.poll(view({ windowMs: 24 * 60 * MIN, endMs: T0 + 600_000 }), T0 + 1_199_500);
  assert.equal(s.series.buckets.at(-1)?.max.r, 1);
  assert.equal(s.raw.at(-1)?.t, T0 + 600_000);
});

test('at the first sample the later rows fill the screen', (t) => {
  const db = join(tempDir(t), 'a.db');
  fill(db, 100, [0, 0]);
  const s = model(t, db).poll(view({ endMs: T0 + 1000 }), T0 + 99_500);
  assert.deepEqual([s.raw.length, s.raw[0]?.t, s.raw.at(-1)?.t], [20, T0, T0 + 19_000]);
});

test('an event just before the recording stopped can be looked at', (t) => {
  const db = join(tempDir(t), 'a.db');
  fill(db, 645, [600, 645]);
  const m = model(t, db);
  const now = T0 + 900_000;
  const [e] = m.poll(view(), now).events;
  assert.equal(e?.id, 'cpu-overloaded');
  const s = m.poll(view({ endMs: e?.worstMs ?? 0 }), now);
  assert.equal(s.current?.t, T0 + 644_000);
  assert.equal(s.findings[0]?.id, 'cpu-overloaded');
});

test('a clock that is set back starts everything again', (t) => {
  const db = join(tempDir(t), 'a.db');
  fill(db, 1200, [900, 1000]);
  const m = model(t, db);
  assert.equal(m.poll(view(), T0 + 1_199_500).events.length, 1);
  const s = m.poll(view(), T0 + 600_500);
  assert.equal(s.stale, false);
  assert.equal(s.current?.t, T0 + 600_000);
  assert.deepEqual(s.events, []);
  assert.equal(m.poll(view(), T0 + 1_100_000).events.length, 1, 'found again');
});

test('events that need the usual values are found once these are known', (t) => {
  const db = join(tempDir(t), 'a.db');
  const samples = run(T0, 800, (i) => (i >= 120 && i < 300 ? { cs: 90_000, us: 40, sy: 20, id: 40 } : {}));
  add(db, samples.slice(0, 400));
  const m = model(t, db);
  assert.deepEqual(m.poll(view(), T0 + 399_500).events, []);
  add(db, samples.slice(400));
  const { events, baseline } = m.poll(view(), T0 + 799_500);
  assert.equal(baseline?.samples, 800);
  assert.deepEqual(events.map((e) => [e.id, e.startMs, e.endMs]), [['switching', T0 + 120_000, T0 + 300_000]]);
});

test('memory that rises for an hour is a finding', (t) => {
  const db = join(tempDir(t), 'a.db');
  add(db, run(T0, 3600, (i) => ({ cache: Math.round(20 * GIB - (i / 3600) * 6 * GIB) })));
  const s = model(t, db).poll(view(), T0 + 3_599_500);
  assert.equal(s.findings.find((f) => f.id === 'memory-climbing')?.severity, 'info');
});

test('events are forgotten after 24 hours', (t) => {
  const db = join(tempDir(t), 'a.db');
  fill(db, 600, [60, 180]);
  const m = model(t, db);
  assert.equal(m.poll(view(), T0 + 600_000).events.length, 1);
  add(db, run(T0 + 24 * 60 * MIN + 100_000, 200));
  assert.equal(m.poll(view(), T0 + 24 * 60 * MIN + 170_000).events.length, 1, 'its end is still inside');
  assert.equal(m.poll(view(), T0 + 24 * 60 * MIN + 250_000).events.length, 0);
});

test('a new database file, and a broken one, are noticed', (t) => {
  const db = join(tempDir(t), 'a.db');
  const remove = (): void => ['', '-wal', '-shm'].forEach((x) => rmSync(db + x, { force: true }));
  fill(db, 100, [0, 60]);
  const m = model(t, db);
  const old = m.poll(view(), T0 + 200_000);
  assert.equal(old.stale, true);
  assert.equal(old.events.length, 1);
  remove();
  add(db, run(T0 + 200_000, 60));
  const s = m.poll(view(), T0 + 212_000);
  assert.equal(s.stale, false);
  assert.equal(s.firstMs, T0 + 200_000);
  assert.deepEqual(s.events, [], 'the events of the old file are gone');
  const other = new DatabaseSync(db);
  other.exec('DROP TABLE samples');
  other.close();
  assert.equal(m.step(T0 + 205_000, -1), null);
  assert.equal(m.poll(view(), T0 + 213_000).state, 'error');
  m.close();
  remove();
  add(db, run(T0 + 200_000, 60));
  assert.equal(m.poll(view(), T0 + 214_000).state, 'ok');
});

test('an event during which the disk blocked the recorder is found once its samples arrive', (t) => {
  for (const stallS of [49, 200]) { // longer than a minute: the screen has already looked at what there was
    const db = join(tempDir(t), 'a.db');
    const samples = run(T0, 700, (i) => (i >= 615 && i < 615 + stallS ? { b: 8, wa: 40, id: 49 } : {}));
    add(db, samples.slice(0, 615));
    const m = model(t, db);
    for (let s = 616; s < 615 + stallS; s += 5) assert.deepEqual(m.poll(view(), T0 + s * 1000).events, []);
    add(db, samples.slice(615));
    const { events } = m.poll(view(), T0 + 830_000);
    assert.deepEqual(events.map((e) => [e.id, e.severity, e.startMs]), [['disk-wait', 'critical', T0 + 600_000]], `${stallS} s`);
  }
});

test('a replaced file is noticed while waiting, and after the clock was set back', (t) => {
  const dir = tempDir(t);
  const db = join(dir, 'a.db');
  Store.openWriter(db).close();
  const m = model(t, db);
  assert.equal(m.poll(view(), T0).state, 'waiting');
  rmSync(db);
  add(db, run(T0, 60));
  assert.equal(m.poll(view(), T0 + 11_000).state, 'ok');

  const other = join(dir, 'b.db');
  add(other, run(T0, 10));
  const n = model(t, other);
  assert.equal(n.poll(view(), T0 + 3600_000).stale, true);
  rmSync(other);
  add(other, run(T0 + 60_000, 100));
  assert.equal(n.poll(view(), T0 + 100_000).stale, false);
});

test('rows of the future are not shown when the screen is filled', (t) => {
  const db = join(tempDir(t), 'a.db');
  add(db, run(T0, 100));
  const s = model(t, db).poll(view({ endMs: T0 + 1000 }), T0 + 5000);
  assert.equal(s.raw.at(-1)?.t, T0 + 5000);
});
