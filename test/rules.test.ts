// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  cellSeverity, COLUMN_HELP, evaluate, LIMITS, memoryTrend, MIN_SAMPLES, verdict, WINDOW_MS,
} from '../src/rules.js';
import {
  COLUMNS, type Baseline, type Column, type Finding, type FindingId, type Host, type Sample, type Series,
  type Severity, type Values,
} from '../src/types.js';

const GIB = 1024 * 1024;
const HOST: Host = { cores: 12, memTotalKiB: 32 * GIB, swapTotalKiB: 8 * GIB };
const BASE: Baseline = { samples: 5000, in: 5000, cs: 8000 };
const QUIET: Values = {
  r: 1, b: 0, swpd: 0, free: 8 * GIB, buff: GIB, cache: 8 * GIB, si: 0, so: 0, bi: 10, bo: 50,
  in: 5000, cs: 8000, us: 5, sy: 2, id: 93, wa: 0, st: 0, gu: 0,
};

// Every finding made in this file passes here, so its texts are always checked.
const seen = new Map<FindingId, Set<Severity>>();
function checkText(f: Finding): Finding {
  const all = { title: 40, evidence: 80, meaning: 160, check: 160 } as const;
  for (const [key, max] of Object.entries(all) as [keyof typeof all, number][]) {
    const text = f[key];
    assert.ok(text.length > 0 && text.length <= max, `${f.id} ${key}: ${text.length} characters: ${text}`);
    assert.doesNotMatch(text, /NaN|Infinity|undefined|null|[\u2013\u2014]/, `${f.id} ${key}`);
  }
  assert.ok(f.columns.length > 0);
  seen.set(f.id, (seen.get(f.id) ?? new Set()).add(f.severity));
  return f;
}

/** 60 samples: `hits` of them with the change, spread over the window, the others quiet. */
function win(change: Partial<Values>, hits = 60, rest: Partial<Values> = {}, n = 60): Sample[] {
  return Array.from({ length: n }, (_, i) => ({
    t: i * 1000, ...QUIET, ...rest, ...((i * 7) % n < hits ? change : {}),
  }));
}
function run(samples: Sample[], host = HOST, baseline: Baseline | null = BASE): Finding[] {
  const found = evaluate(samples, host, baseline).map(checkText);
  assert.equal(new Set(found.map((f) => f.id)).size, found.length, 'one finding per id');
  return found;
}
const brief = (found: Finding[]): string[] => found.map((f) => `${f.id}:${f.severity}`);
const levelOf = (id: FindingId, samples: Sample[], host = HOST, baseline: Baseline | null = BASE): Severity | null =>
  run(samples, host, baseline).find((f) => f.id === id)?.severity ?? null;

test('a quiet machine has no findings', () => {
  assert.equal(WINDOW_MS, 60_000);
  assert.deepEqual(run(win({})), []);
});

test('fewer than MIN_SAMPLES samples say nothing', () => {
  const bad = { r: 50 };
  assert.deepEqual(run([]), []);
  assert.deepEqual(run(win(bad, 60, {}, MIN_SAMPLES - 1)), []);
  assert.deepEqual(brief(run(win(bad, 60, {}, MIN_SAMPLES))), ['cpu-overloaded:critical']);
});

// Just below and just above each threshold.
const busy = (id: number): Partial<Values> => ({ id, us: 100 - id - 2 });
const avail = (percent: number): Partial<Values> => ({ free: 0, buff: 0, cache: Math.round(0.32 * GIB * percent) });
const steps: [FindingId, Partial<Values>, Severity | null][] = [
  ['cpu-overloaded', { r: 12 }, null],
  ['cpu-overloaded', { r: 13 }, 'warning'],
  ['cpu-overloaded', { r: 24 }, 'warning'],
  ['cpu-overloaded', { r: 25 }, 'critical'],
  ['cpu-busy', busy(15), null],
  ['cpu-busy', busy(14), 'info'],
  ['cpu-busy', { ...busy(14), r: 12 }, 'info'],
  ['cpu-busy', { ...busy(14), r: 13 }, null],
  ['cpu-busy', { id: 0, wa: 15, us: 83 }, null], // waiting is not work
  ['cpu-busy', { id: 0, st: 15, us: 83 }, null], // nor is stolen time
  ['kernel-heavy', { sy: 30, us: 10 }, null],
  ['kernel-heavy', { sy: 31, us: 10 }, 'warning'],
  ['kernel-heavy', { sy: 40, us: 40 }, null],
  ['disk-wait', { b: 1 }, 'warning'],
  ['disk-wait', { b: 5 }, 'warning'],
  ['disk-wait', { b: 6 }, 'critical'],
  ['disk-wait', { wa: 9 }, null],
  ['disk-wait', { wa: 10 }, 'warning'],
  ['disk-wait', { wa: 24 }, 'warning'],
  ['disk-wait', { wa: 25 }, 'critical'],
  ['memory-low', avail(10.1), null],
  ['memory-low', avail(9.9), 'warning'],
  ['memory-low', avail(5.1), 'warning'],
  ['memory-low', avail(4.9), 'critical'],
  ['steal', { st: 5 }, null],
  ['steal', { st: 6 }, 'warning'],
  ['steal', { st: 10 }, 'warning'],
  ['steal', { st: 11 }, 'critical'],
  ['free-low-ok', { free: 1.7 * GIB, cache: 10 * GIB }, null],
  ['free-low-ok', { free: 1.5 * GIB, cache: 10 * GIB }, 'ok'],
  ['free-low-ok', avail(20.1), 'ok'],
  ['free-low-ok', avail(19.9), null],
  ['swap-idle-ok', { swpd: 10 * 1024 - 1 }, null],
  ['swap-idle-ok', { swpd: 10 * 1024 }, 'ok'],
  ['switching', { cs: 60_000 }, null], // the floor: 12 cores x 5000
  ['switching', { cs: 60_001 }, 'info'],
  ['switching', { cs: 60_001, sy: 14 }, 'info'],
  ['switching', { cs: 60_001, sy: 15 }, 'warning'],
  ['interrupts', { in: 36_000 }, null],
  ['interrupts', { in: 36_001 }, 'info'],
  ['interrupts', { in: 36_001, sy: 15 }, 'warning'],
];
for (const [id, change, expected] of steps) {
  test(`${id} with ${JSON.stringify(change)}: ${expected ?? 'nothing'}`, () => {
    assert.equal(levelOf(id, win(change)), expected);
    // Sustained means at least half of the window; single spikes never fire.
    // The quiet samples keep swap and memory as they are, those are states and not spikes.
    if (expected === null || id === 'swap-idle-ok') return;
    assert.notEqual(levelOf(id, win(change, 30)), null, 'half of the window counts');
    assert.equal(levelOf(id, win(change, 29)), null, 'less than half does not');
    assert.equal(levelOf(id, win(change, 1)), null, 'a single spike does not');
  });
}

test('critical needs half of the window at the critical level', () => {
  assert.equal(levelOf('cpu-overloaded', win({ r: 40 }, 30, { r: 14 })), 'critical');
  assert.equal(levelOf('cpu-overloaded', win({ r: 40 }, 29, { r: 14 })), 'warning');
  assert.equal(levelOf('disk-wait', win({ b: 9 }, 29, { b: 1 })), 'warning');
});

test('swapping: a fifth of the samples is enough, critical only both ways with little memory', () => {
  assert.equal(levelOf('swapping', win({ si: 50 }, 11)), null);
  assert.equal(levelOf('swapping', win({ si: 50 }, 12)), 'warning');
  assert.equal(levelOf('swapping', win({ so: 50 }, 12)), 'warning');
  const both = { si: 50, so: 50 };
  assert.equal(levelOf('swapping', win(both, 12)), 'warning', 'enough memory');
  assert.equal(levelOf('swapping', win(both, 12, avail(9))), 'critical');
  assert.equal(levelOf('swapping', win(both, 11, avail(9))), null);
  assert.equal(levelOf('swapping', win({ si: 50 }, 60, avail(9))), 'warning', 'one direction');
});

test('swapping says which way the data goes', () => {
  const text = (v: Partial<Values>): string => run(win(v)).find((f) => f.id === 'swapping')?.meaning ?? '';
  assert.match(text({ so: 90, si: 10 }), /moved out/);
  assert.match(text({ so: 10, si: 90 }), /read back/);
});

test('swap in use is only called quiet without any traffic', () => {
  const parked = { swpd: 500 * 1024 };
  assert.equal(levelOf('swap-idle-ok', win({}, 60, parked)), 'ok');
  assert.equal(levelOf('swap-idle-ok', win({ si: 1 }, 1, parked)), null);
  assert.equal(levelOf('swap-idle-ok', win({ so: 1 }, 1, parked)), null);
});

test('switching and interrupts need a trusted median and 5 times its value', () => {
  const many = win({ cs: 100_000, in: 100_000 });
  const ids = (baseline: Baseline | null): FindingId[] => run(many, HOST, baseline).map((f) => f.id);
  assert.deepEqual(ids({ samples: 600, cs: 20_000, in: 20_000 }), ['switching', 'interrupts']);
  assert.deepEqual(ids({ samples: 599, cs: 20_000, in: 20_000 }), []);
  assert.deepEqual(ids({ samples: 600, cs: 20_001, in: 20_001 }), []);
  assert.deepEqual(ids({ samples: 600, cs: 0, in: 0 }), ['switching', 'interrupts']);
  assert.deepEqual(ids(null), []);
});

test('the evidence holds the numbers that were computed', () => {
  const evidence = (id: FindingId, samples: Sample[]): string => run(samples).find((f) => f.id === id)?.evidence ?? '';
  assert.equal(
    evidence('cpu-overloaded', win({ r: 27, us: 90, sy: 7, id: 3 }, 58)),
    'r 27 on 12 cores, too high in 58 of 60 samples, CPU 97% busy',
  );
  assert.equal(evidence('disk-wait', win({ b: 1, wa: 8 }, 45)), 'b 1, wa 8% (1.0 of 12 cores), in 45 of 60 samples');
  assert.equal(evidence('swapping', win({ si: 60, so: 0 }, 20)), 'si 20, so 0 KiB/s on average, active in 20 of 60 samples');
  assert.equal(evidence('memory-low', win(avail(9.99))), 'About 3.2 GiB of 32.0 GiB (9.9%) still available, an estimate');
  assert.equal(evidence('switching', win({ cs: 90_000 })), 'cs 90000/s, usual here is 8000/s, sy 2%');
});

test('sorted: critical, warning, info, ok', () => {
  const found = run(win({ swpd: GIB, cs: 90_000, wa: 12, r: 30 }));
  assert.deepEqual(brief(found), ['cpu-overloaded:critical', 'disk-wait:warning', 'switching:info', 'swap-idle-ok:ok']);
});

test('odd hosts', () => {
  const one: Host = { cores: 1, memTotalKiB: GIB, swapTotalKiB: 0 };
  assert.equal(levelOf('cpu-overloaded', win({ r: 1 }), one), null);
  assert.equal(levelOf('cpu-overloaded', win({ r: 2 }), one), 'warning');
  assert.equal(levelOf('cpu-overloaded', win({ r: 3 }), one), 'critical');
  assert.equal(levelOf('disk-wait', win({ b: 1 }), one), 'warning', 'one blocked task is never critical');
  assert.equal(levelOf('disk-wait', win({ b: 2 }), one), 'critical');

  const unknown: Host = { cores: 0, memTotalKiB: 0, swapTotalKiB: 0 };
  assert.deepEqual(run(win({}), unknown), []);
  assert.deepEqual(brief(run(win({ free: 0, buff: 0, cache: 0, si: 5, so: 5 }), unknown)), ['swapping:warning']);
  assert.equal(levelOf('cpu-overloaded', win({ r: 2 }), unknown), 'warning');
  assert.deepEqual(run(win({ gu: null })), []);
});

test('texts stay short and clean with extreme numbers', () => {
  const huge: Host = { cores: 1024, memTotalKiB: 24_000 * GIB, swapTotalKiB: 0 };
  const big = 99_999_999;
  const found = [
    ...run(win({
      r: 99_999, b: 99_999, wa: 100, st: 100, sy: 100, us: 0, id: 0, si: big, so: big, cs: big, in: big, gu: null, ...avail(4),
    }), huge),
    ...run(win({ id: 0, us: 100, sy: 0, swpd: 20_000 * GIB, free: 10, cache: 23_000 * GIB }), huge),
    ...run(win({ ...avail(0), r: 9 }), { cores: 1, memTotalKiB: 1, swapTotalKiB: 0 }),
  ];
  assert.ok(found.length > 9);
});

// Memory trend

/** One slot per value (GiB in use on the 32 GiB host), null for a hole. */
function series(used: (number | null)[], bucketMs = 60_000, host = HOST): Series {
  return {
    fromMs: 1_000_000_000_000,
    bucketMs,
    buckets: used.map((u, i) => {
      if (u === null) return null;
      const v: Values = { ...QUIET, free: host.memTotalKiB - u * GIB, buff: 0, cache: 0 };
      return { t: 1_000_000_000_000 + i * bucketMs, n: 60, avg: v, max: v, peak: { busy: 0, disk: 0, swap: 0, tasks: 0 } };
    }),
  };
}
const each = (n: number, f: (i: number) => number | null): (number | null)[] => Array.from({ length: n }, (_, i) => f(i));
function trend(used: (number | null)[], bucketMs = 60_000, host = HOST): Finding | null {
  const f = memoryTrend(series(used, bucketMs, host), host);
  return f && checkText(f);
}
/** Repeatable noise from -1 to 1. */
const noise = (i: number): number => Math.sin(i * 12.9898) * Math.cos(i * 78.233);

test('trend: a steady climb is found, with the time until full', () => {
  // 0.1 GiB per minute from 10 GiB: after 30 min 12.9 used, 19.1 left = 191 min.
  const f = trend(each(30, (i) => 10 + i * 0.1));
  assert.equal(f?.severity, 'info');
  assert.equal(f?.evidence, '+3.0 GiB in 30 min, full in about 3 h 10 min at this pace');
  assert.equal(trend(each(30, (i) => 10 + i * 0.1 + 0.1 * noise(i)))?.severity, 'info', 'a little noise is fine');
});

test('trend: a warning when memory is full within the hour', () => {
  // 0.2 GiB per minute: 12 GiB left is one hour.
  assert.equal(trend(each(30, (i) => 19.9 - 29 * 0.2 + i * 0.2))?.severity, 'info');
  const f = trend(each(30, (i) => 20.1 - 29 * 0.2 + i * 0.2));
  assert.equal(f?.severity, 'warning');
  assert.match(f?.evidence ?? '', /full in about 1 h /);
  assert.match(trend(each(30, (i) => 32 - (29 - i) * 0.2))?.evidence ?? '', /full in about 1 min /);
});

test('trend: needs 15 minutes and a rise that matters', () => {
  assert.equal(trend(each(14, (i) => 10 + i * 0.2)), null);
  assert.ok(trend(each(15, (i) => 10 + i * 0.2)));
  // 5 % of 32 GiB is 1.6 GiB.
  assert.equal(trend(each(60, (i) => 10 + (i * 1.5) / 60)), null);
  assert.ok(trend(each(60, (i) => 10 + (i * 1.7) / 60)));
  // On a small machine 5 % would be nothing: at least 200 MiB.
  const small: Host = { cores: 1, memTotalKiB: GIB, swapTotalKiB: 0 };
  assert.equal(trend(each(30, (i) => 0.3 + (i * 0.18) / 30), 60_000, small), null);
  assert.ok(trend(each(30, (i) => 0.3 + (i * 0.21) / 30), 60_000, small));
});

test('trend: flat, falling, noisy and stepwise memory is no climb', () => {
  assert.equal(trend(each(60, () => 10)), null);
  assert.equal(trend(each(60, (i) => 20 - i * 0.1)), null);
  assert.equal(trend(each(60, (i) => 10 + 3 * noise(i))), null);
  assert.equal(trend(each(60, (i) => 10 + i * 0.05 + 2 * noise(i))), null);
  for (const levels of [2, 3, 4]) {
    for (const n of [15, 30, 60]) {
      assert.equal(trend(each(n, (i) => 10 + 2 * Math.floor((i * levels) / n))), null, `${levels} steps in ${n} min`);
    }
  }
});

test('trend: a climb that ended is over, one that started late is found', () => {
  assert.equal(trend(each(60, (i) => 10 + Math.min(i, 48) * 0.1)), null);
  const late = trend(each(60, (i) => 10 + Math.max(0, i - 28) * 0.1));
  assert.match(late?.evidence ?? '', / in 30 min, /);
});

test('trend: short holes are fine, long ones are never bridged', () => {
  const climb = (i: number): number => 10 + i * 0.1;
  assert.ok(trend(each(30, (i) => (i === 10 || i === 11 ? null : climb(i)))), '2 min');
  // The rise before the hole does not count: 14 minutes are left after it.
  assert.equal(trend(each(30, (i) => (i >= 13 && i < 16 ? null : climb(i)))), null, '3 min');
  const after = trend(each(60, (i) => (i >= 30 && i < 40 ? null : climb(i))));
  assert.match(after?.evidence ?? '', /^\+2\.0 GiB in 20 min/, 'only the part after the hole');
  // A reboot in the hole: low before, high after, both flat.
  assert.equal(trend(each(60, (i) => (i < 28 ? 4 : i < 32 ? null : 12))), null);
});

test('trend: an old climb is not reported as current', () => {
  const climb = (end: number): (number | null)[] => each(40, (i) => (i < end ? 10 + i * 0.1 : null));
  assert.ok(trend(climb(37)), 'the current slot plus 2 minutes');
  assert.equal(trend(climb(36)), null);
});

test('trend: other slot sizes and empty input', () => {
  assert.ok(trend(each(180, (i) => 10 + i * 0.02), 10_000));
  assert.ok(trend(each(12, (i) => 10 + i * 0.5), 300_000));
  assert.equal(trend(each(9, (i) => 10 + i * 0.5), 300_000), null, 'too few points');
  assert.equal(trend([]), null);
  assert.equal(trend(each(60, () => null)), null);
  assert.equal(trend(each(60, (i) => 10 + i * 0.1), 60_000, { ...HOST, memTotalKiB: 0 }), null);
});

// Single cells

test('cells use the same limits as the findings', () => {
  const cell = (c: Column, v: Partial<Values>, host = HOST, base: Baseline | null = BASE) =>
    cellSeverity(c, { ...QUIET, ...v }, host, base);
  for (const c of COLUMNS) assert.equal(cell(c, {}), null, c);
  assert.equal(cell('r', { r: 12 }), null);
  assert.equal(cell('r', { r: 13 }), 'warning');
  assert.equal(cell('r', { r: 25 }), 'critical');
  assert.equal(cell('b', { b: 1 }), 'warning');
  assert.equal(cell('b', { b: 6 }), 'critical');
  assert.equal(cell('wa', { wa: 10 }), 'warning');
  assert.equal(cell('wa', { wa: 25 }), 'critical');
  assert.equal(cell('sy', { sy: 31, us: 30 }), 'warning');
  assert.equal(cell('sy', { sy: 31, us: 31 }), null);
  assert.equal(cell('st', { st: 6 }), 'warning');
  assert.equal(cell('st', { st: 11 }), 'critical');
  assert.equal(cell('free', { free: 0 }), null, 'low free alone is normal');
  assert.equal(cell('free', avail(9)), 'warning');
  assert.equal(cell('free', avail(4)), 'critical');
  assert.equal(cell('free', avail(4), { ...HOST, memTotalKiB: 0 }), null);
  assert.equal(cell('si', { si: 1 }), 'warning');
  assert.equal(cell('so', { si: 1 }), null);
  assert.equal(cell('so', { si: 1, so: 1, ...avail(4) }), 'critical');
  assert.equal(cell('cs', { cs: 90_000 }), null);
  assert.equal(cell('cs', { cs: 90_000, sy: 15 }), 'warning');
  assert.equal(cell('in', { in: 90_000, sy: 15 }), 'warning');
  assert.equal(cell('in', { in: 90_000, sy: 15 }, HOST, null), null);
  assert.equal(cell('gu', { gu: null }), null);
});

// Texts

test('every column has a short explanation', () => {
  assert.deepEqual(Object.keys(COLUMN_HELP), [...COLUMNS]);
  for (const c of COLUMNS) {
    const { name, help } = COLUMN_HELP[c];
    assert.ok(name.length > 0 && name.length <= 20, name);
    assert.ok(help.length > 20 && help.length <= 150, `${c}: ${help.length}`);
    assert.doesNotMatch(help, /[\u2013\u2014]/);
  }
});

const fake = (id: FindingId, severity: Severity): Finding =>
  ({ id, severity, title: 'x', evidence: 'x', meaning: 'x', check: 'x', columns: ['r'] });

test('the verdict names the worst first', () => {
  const healthy = { severity: 'ok', text: 'Healthy: nothing is under pressure' };
  assert.deepEqual(verdict([]), healthy);
  assert.deepEqual(verdict([fake('free-low-ok', 'ok'), fake('swap-idle-ok', 'ok')]), healthy);
  assert.deepEqual(
    verdict([fake('disk-wait', 'warning'), fake('cpu-busy', 'info'), fake('cpu-overloaded', 'critical')]),
    { severity: 'critical', text: 'CPU overloaded, waiting for disk' },
  );
  assert.deepEqual(verdict([fake('disk-wait', 'warning')]), { severity: 'warning', text: 'Waiting for disk' });
  assert.deepEqual(verdict([fake('cpu-busy', 'info')]), { severity: 'info', text: 'No problem, but note: CPU busy' });
});

test('the verdict always fits in 70 characters', () => {
  const pressure: FindingId[] = ['steal', 'switching', 'interrupts', 'memory-climbing', 'kernel-heavy', 'disk-wait', 'swapping', 'memory-low', 'cpu-overloaded'];
  for (const severity of ['info', 'warning', 'critical'] as const) {
    for (let n = 1; n <= pressure.length; n++) {
      const { text } = verdict(pressure.slice(0, n).map((id) => fake(id, severity)));
      assert.ok(text.length <= 70, `${text.length}: ${text}`);
    }
  }
  assert.match(verdict(pressure.map((id) => fake(id, 'warning'))).text, / and \d more$/);
});

test('every finding was seen, so every text was checked', () => {
  const expected: Record<FindingId, Severity[]> = {
    'cpu-overloaded': ['warning', 'critical'],
    'cpu-busy': ['info'],
    'kernel-heavy': ['warning'],
    'disk-wait': ['warning', 'critical'],
    'swapping': ['warning', 'critical'],
    'memory-low': ['warning', 'critical'],
    'memory-climbing': ['info', 'warning'],
    'switching': ['info', 'warning'],
    'interrupts': ['info', 'warning'],
    'steal': ['warning', 'critical'],
    'free-low-ok': ['ok'],
    'swap-idle-ok': ['ok'],
  };
  for (const [id, levels] of Object.entries(expected) as [FindingId, Severity[]][]) {
    assert.deepEqual([...(seen.get(id) ?? [])].sort(), [...levels].sort(), id);
  }
  assert.equal(LIMITS.sustainedShare, 0.5);
});
