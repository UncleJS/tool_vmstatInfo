// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EventHistory } from '../src/events.js';
import { MIN_SAMPLES, WINDOW_MS } from '../src/rules.js';
import type { Host, Sample, Values } from '../src/types.js';

const HOST: Host = { cores: 4, memTotalKiB: 16_000_000, swapTotalKiB: 0 };
const QUIET: Values = {
  r: 1, b: 0, swpd: 0, free: 8_000_000, buff: 100_000, cache: 4_000_000, si: 0, so: 0, bi: 0, bo: 0,
  in: 500, cs: 900, us: 5, sy: 2, id: 93, wa: 0, st: 0, gu: null,
};
const START = Date.UTC(2026, 0, 1);
const at = (i: number): number => START + i * WINDOW_MS;

/** One entry per minute: a change to the quiet values, or null when nothing was recorded. */
function history(windows: (Partial<Values> | null)[]): EventHistory {
  const h = new EventHistory();
  windows.forEach((change, i) => {
    if (change) h.add(at(i), samples(i, change), HOST, null);
  });
  return h;
}
const samples = (i: number, change: Partial<Values>, n = 60): Sample[] =>
  Array.from({ length: n }, (_, s) => ({ t: at(i) + s * 1000, ...QUIET, ...change }));
/** [id, first minute, minute after the last] */
const spans = (h: EventHistory): [string, number, number][] =>
  h.list().map((e) => [e.id, (e.startMs - START) / WINDOW_MS, (e.endMs - START) / WINDOW_MS]);

const HIGH = { r: 6 };
const DISK = { b: 1 };

test('quiet, info and ok make no events', () => {
  assert.deepEqual(history([{}, { us: 98, sy: 2, id: 0 }, { swpd: 500_000 }]).list(), []);
});

test('windows in a row are one event', () => {
  assert.deepEqual(spans(history([{}, HIGH, HIGH, HIGH, {}])), [['cpu-overloaded', 1, 4]]);
  const [e] = history([{ r: 13, us: 98, id: 0 }, { r: 40, us: 98, id: 0 }, { r: 14, us: 98, id: 0 }]).list();
  assert.equal((e!.worstMs - e!.startMs) / 60_000, 2, 'the worst minute is the second one');
});

test('one quiet window in between is bridged, two are not', () => {
  assert.deepEqual(spans(history([HIGH, {}, HIGH])), [['cpu-overloaded', 0, 3]]);
  assert.deepEqual(spans(history([HIGH, {}, {}, HIGH])), [['cpu-overloaded', 3, 4], ['cpu-overloaded', 0, 1]]);
});

test('a hole in the recording is bridged over one window at most', () => {
  assert.deepEqual(spans(history([HIGH, null, HIGH])), [['cpu-overloaded', 0, 3]]);
  assert.deepEqual(spans(history([HIGH, null, null, HIGH])), [['cpu-overloaded', 3, 4], ['cpu-overloaded', 0, 1]]);
  // Windows with too few samples count as a hole, also when they look bad.
  const h = new EventHistory();
  h.add(at(0), samples(0, HIGH), HOST, null);
  h.add(at(1), samples(1, HIGH, MIN_SAMPLES - 1), HOST, null);
  h.add(at(2), samples(2, HIGH, MIN_SAMPLES - 1), HOST, null);
  assert.deepEqual(spans(h), [['cpu-overloaded', 0, 1]]);
  h.add(at(3), samples(3, HIGH), HOST, null);
  assert.deepEqual(spans(h), [['cpu-overloaded', 3, 4], ['cpu-overloaded', 0, 1]]);
});

test('different findings are different events, newest first', () => {
  assert.deepEqual(spans(history([HIGH, { ...HIGH, ...DISK }, DISK])), [['disk-wait', 1, 3], ['cpu-overloaded', 0, 2]]);
});

test('an event keeps the severity and the numbers of its worst window', () => {
  const [event] = history([{ r: 6 }, { r: 20 }, { r: 9 }, { r: 6 }]).list();
  assert.equal(event?.severity, 'critical');
  assert.match(event?.evidence ?? '', /^r 20 /);
  assert.equal(event?.endMs, at(4));
  // Also when all windows have the same severity.
  for (const order of [[5, 8, 6], [8, 5, 6], [5, 6, 8]]) {
    assert.match(history(order.map((r) => ({ r }))).list()[0]?.evidence ?? '', /^r 8 /, order.join());
  }
  // Less available memory is worse.
  const low = [1_500_000, 1_000_000, 1_300_000].map((cache) => ({ free: 0, buff: 0, cache }));
  assert.match(history(low).list()[0]?.evidence ?? '', /^About 977 MiB /);
});

test('expire drops events that ended before the limit', () => {
  const h = history([HIGH, {}, {}, HIGH, HIGH]);
  h.expire(at(1) - 1);
  assert.equal(h.list().length, 2);
  h.expire(at(1));
  assert.deepEqual(spans(h), [['cpu-overloaded', 3, 5]]);
  h.expire(at(4));
  assert.equal(h.list().length, 1, 'still partly inside');
  h.expire(at(5));
  assert.deepEqual(h.list(), []);
  // A forgotten event does not come back.
  h.add(at(5), samples(5, HIGH), HOST, null);
  assert.deepEqual(spans(h), [['cpu-overloaded', 5, 6]]);
});

test('list returns copies', () => {
  const h = history([HIGH]);
  const before = h.list();
  h.add(at(1), samples(1, HIGH), HOST, null);
  assert.equal(before[0]?.endMs, at(1));
  (h.list()[0] as { endMs: number }).endMs = 0;
  assert.equal(h.list()[0]?.endMs, at(2));
});
