// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { Model, type View } from '../src/model.js';
import { Store } from '../src/store.js';
import { HOST, run, tempDir } from './helpers.js';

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
