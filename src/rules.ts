// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

// Turns vmstat numbers into plain statements. Pure functions, no clock, no I/O.
import { formatDuration } from './timefmt.js';
import {
  availableKiB, busyOf,
  type Baseline, type Column, type Finding, type FindingId, type Host, type Sample, type Series,
  type Severity, type Values,
} from './types.js';

const MIN = 60_000;
const MIB = 1024; // in KiB

export const WINDOW_MS = 60_000;
export const MIN_SAMPLES = 20;

export const LIMITS = {
  /** "Sustained": true for at least this share of the samples, so a single spike never counts. */
  sustainedShare: 0.5,

  /** r above cores x this: more tasks want to run than there are cores. */
  runWarn: 1,
  /** r above cores x this: critical. */
  runCrit: 2,
  /** CPU busy above this % while r still fits the cores. */
  busyPct: 85,
  /** Kernel time above this %, and also above us. */
  kernelPct: 30,

  /** Tasks stuck on I/O from this number on. */
  blockedWarn: 1,
  /** Critical from this share of the cores on ... */
  blockedCritCoreShare: 0.5,
  /** ... but never below this number of tasks. */
  blockedCritMin: 2,
  /** Idle time waiting for disk, % of all cores. */
  waitWarnPct: 10,
  waitCritPct: 25,

  /** Swap traffic counts when it is seen in at least this share of the samples. */
  swapShare: 0.2,
  /** Less swap in use than this is not worth a word. */
  swapUsedMinKiB: 10 * MIB,

  /** Available memory below this % of the total. */
  availWarnPct: 10,
  availCritPct: 5,
  /** Free memory below this % looks alarming ... */
  freeLowPct: 5,
  /** ... but is fine while at least this % is available. */
  availOkPct: 20,

  /** The memory trend needs an unbroken recording of at least this length ... */
  climbMinMs: 15 * MIN,
  /** ... with at least this many slots, */
  climbMinPoints: 10,
  /** in which no hole is longer than this (a longer one may hide a reboot). */
  climbMaxGapMs: 2 * MIN,
  /** How well a straight line must fit. A staircase of four equal steps reaches 0.94. */
  climbMinR2: 0.95,
  /** The last third must still climb at this share of the overall pace. */
  climbStillShare: 0.5,
  /** The rise must be at least this % of the total memory ... */
  climbMinRisePct: 5,
  /** ... and at least this much. */
  climbMinRiseKiB: 200 * MIB,
  /** Memory full sooner than this: warning. */
  climbWarnMs: 60 * MIN,

  /** cs or in above the machine's own median x this. */
  unusualFactor: 5,
  /** ... and above this per second and core, so that a quiet machine never counts. */
  csFloorPerCore: 5000,
  /** Well above the timer ticks, which alone can be 1000 per second and busy core. */
  inFloorPerCore: 3000,
  /** The median is trusted from this many samples on. */
  baselineMinSamples: 600,
  /** Many switches or interrupts are a warning from this kernel time (%) on. */
  unusualKernelPct: 15,

  /** Time taken by the hypervisor, above this %. */
  stealWarnPct: 5,
  stealCritPct: 10,
};

type Level = 'warning' | 'critical' | null;

const RANK: Record<Severity, number> = { critical: 0, warning: 1, info: 2, ok: 3 };

const coresOf = (host: Host): number => Math.max(1, host.cores);
const blockedCrit = (host: Host): number =>
  Math.max(LIMITS.blockedCritMin, coresOf(host) * LIMITS.blockedCritCoreShare);

/** Available memory in % of the total, or null when the total is unknown. */
function availablePct(v: Values, host: Host): number | null {
  return host.memTotalKiB > 0 ? Math.min(100, (availableKiB(v) / host.memTotalKiB) * 100) : null;
}

/** cs or in far above what is normal on this machine. */
function unusual(column: 'cs' | 'in', v: Values, host: Host, baseline: Baseline | null): boolean {
  if (!baseline || baseline.samples < LIMITS.baselineMinSamples) return false;
  const floor = coresOf(host) * (column === 'cs' ? LIMITS.csFloorPerCore : LIMITS.inFloorPerCore);
  return v[column] >= baseline[column] * LIMITS.unusualFactor && v[column] > floor;
}

/** Judges one single cell of the raw table. evaluate() uses the same limits over a whole window. */
export function cellSeverity(column: Column, values: Values, host: Host, baseline: Baseline | null): Level {
  const v = values;
  const above = (x: number, warn: number, crit: number): Level =>
    x > crit ? 'critical' : x > warn ? 'warning' : null;
  const from = (x: number, warn: number, crit: number): Level =>
    x >= crit ? 'critical' : x >= warn ? 'warning' : null;

  switch (column) {
    case 'r':
      return above(v.r, coresOf(host) * LIMITS.runWarn, coresOf(host) * LIMITS.runCrit);
    case 'b':
      return from(v.b, LIMITS.blockedWarn, blockedCrit(host));
    case 'wa':
      return from(v.wa, LIMITS.waitWarnPct, LIMITS.waitCritPct);
    case 'sy':
      return v.sy > LIMITS.kernelPct && v.sy > v.us ? 'warning' : null;
    case 'st':
      return above(v.st, LIMITS.stealWarnPct, LIMITS.stealCritPct);
    case 'free': {
      // Low free memory alone is normal, so the cell is judged by what is available.
      const pct = availablePct(v, host);
      if (pct === null) return null;
      return pct < LIMITS.availCritPct ? 'critical' : pct < LIMITS.availWarnPct ? 'warning' : null;
    }
    case 'si':
    case 'so':
      if (v[column] <= 0) return null;
      return v.si > 0 && v.so > 0 && cellSeverity('free', v, host, baseline) ? 'critical' : 'warning';
    case 'in':
    case 'cs':
      return v.sy >= LIMITS.unusualKernelPct && unusual(column, v, host, baseline) ? 'warning' : null;
    default:
      return null;
  }
}

/** The value that at least half of the samples reach. */
function typical(values: number[]): number {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

const mean = (values: number[]): number => values.reduce((a, b) => a + b, 0) / Math.max(1, values.length);

/** 1234 MiB as "1.2 GiB". */
function size(kib: number): string {
  const mib = kib / MIB;
  return mib >= 1024 ? `${(mib / 1024).toFixed(1)} GiB` : `${Math.round(mib)} MiB`;
}

/** Rounded down, so that 9.97 does not read as the limit of 10. */
function pct(x: number): string {
  return `${x < 10 ? (Math.floor(x * 10) / 10).toFixed(1) : Math.floor(x)}%`;
}

/** Findings for the samples of about one minute. Too few samples: no findings. */
export function evaluate(samples: Sample[], host: Host, baseline: Baseline | null): Finding[] {
  const n = samples.length;
  if (n < MIN_SAMPLES) return [];

  const cores = coresOf(host);
  const count = (test: (s: Sample) => boolean): number => samples.filter(test).length;
  const sustained = (test: (s: Sample) => boolean): boolean => count(test) >= n * LIMITS.sustainedShare;
  const mid = (c: Exclude<Column, 'gu'>): number => typical(samples.map((s) => s[c]));
  /** The level that the cells of a column hold for at least half of the window. */
  const level = (c: Column): Level => {
    const cells = samples.map((s) => cellSeverity(c, s, host, baseline));
    if (cells.filter((x) => x === 'critical').length >= n * LIMITS.sustainedShare) return 'critical';
    return cells.filter((x) => x !== null).length >= n * LIMITS.sustainedShare ? 'warning' : null;
  };
  const cell = (c: Column) => (s: Sample): boolean => cellSeverity(c, s, host, baseline) !== null;
  const out: Finding[] = [];

  // CPU
  const run = level('r');
  const busy = typical(samples.map(busyOf));
  if (run) {
    out.push({
      id: 'cpu-overloaded',
      severity: run,
      title: 'CPU overloaded',
      evidence: `r ${mid('r')} on ${cores} cores, too high in ${count(cell('r'))} of ${n} samples, CPU ${busy}% busy`,
      meaning: 'More tasks want to run than there are cores, so some must wait for their turn. Programs feel slower.',
      check: 'Processes tab (key 3): see which programs use the most CPU. Stop them, or run them later or with nice.',
      columns: ['r', 'us', 'sy', 'id'],
    });
  } else if (sustained((s) => busyOf(s) > LIMITS.busyPct)) {
    out.push({
      id: 'cpu-busy',
      severity: 'info',
      title: 'CPU busy, still coping',
      evidence: `CPU ${busy}% busy, r ${mid('r')} on ${cores} cores`,
      meaning: 'Nearly all cores are working, but there is hardly a queue. Fine for a heavy job, with little room for more.',
      check: 'Nothing to fix if you started the work yourself. Otherwise see the Processes tab (key 3).',
      columns: ['us', 'sy', 'id', 'r'],
    });
  }

  if (level('sy')) {
    out.push({
      id: 'kernel-heavy',
      severity: 'warning',
      title: 'Kernel uses most of the CPU time',
      evidence: `sy ${mid('sy')}%, us ${mid('us')}%, in ${count(cell('sy'))} of ${n} samples`,
      meaning: 'The CPU spends more time inside the kernel than in your programs: system calls, network, disk or memory work.',
      check: 'Processes tab (key 3) for the busiest program. "perf top" (as root) shows what the kernel is doing.',
      columns: ['sy', 'us', 'in', 'cs'],
    });
  }

  const steal = level('st');
  if (steal) {
    out.push({
      id: 'steal',
      severity: steal,
      title: 'The host takes CPU time away',
      evidence: `st ${mid('st')}%, too high in ${count(cell('st'))} of ${n} samples`,
      meaning: 'This is a virtual machine, and its host gives the CPU to others while this machine wants to work.',
      check: 'Nothing inside this machine fixes it. Look at the load of the host, or ask the provider.',
      columns: ['st'],
    });
  }

  // Disk
  const waits = [level('b'), level('wa')];
  if (waits.some((x) => x !== null)) {
    const wa = mid('wa');
    out.push({
      id: 'disk-wait',
      severity: waits.includes('critical') ? 'critical' : 'warning',
      title: 'Waiting for disk',
      evidence: `b ${mid('b')}, wa ${wa}% (${((wa / 100) * cores).toFixed(1)} of ${cores} cores), `
        + `in ${count((s) => cell('b')(s) || cell('wa')(s))} of ${n} samples`,
      meaning: 'Tasks are stuck until a disk (or network drive) answers. wa is spread over all cores, so a small value can matter.',
      check: 'Compare bi and bo to see if it reads or writes. "ps -eo state,pid,cmd | grep ^D" lists the stuck tasks.',
      columns: ['b', 'wa', 'bi', 'bo'],
    });
  }

  // Memory
  const low = level('free');
  const often = (test: (s: Sample) => boolean): boolean => count(test) >= n * LIMITS.swapShare;
  if (often((s) => s.si + s.so > 0)) {
    const both = often((s) => s.si > 0) && often((s) => s.so > 0);
    const [si, so] = [mean(samples.map((s) => s.si)), mean(samples.map((s) => s.so))];
    out.push({
      id: 'swapping',
      severity: both && low ? 'critical' : 'warning',
      title: 'Swapping',
      evidence: `si ${Math.ceil(si)}, so ${Math.ceil(so)} KiB/s on average, `
        + `active in ${count((s) => s.si + s.so > 0)} of ${n} samples`,
      meaning: so > si
        ? 'Memory is being moved out to swap to make room. Programs get slow when they need it back.'
        : 'Memory is being read back from swap. Programs that wait for it feel slow.',
      check: 'Processes tab (key 3): see which programs use the most memory, and close what you do not need.',
      columns: ['si', 'so', 'swpd', 'free'],
    });
  }

  const available = typical(samples.map(availableKiB));
  const amount = (kib: number): string =>
    `${size(kib)} of ${size(host.memTotalKiB)} (${pct(Math.min(100, (kib / host.memTotalKiB) * 100))})`;
  if (low) {
    out.push({
      id: 'memory-low',
      severity: low,
      title: low === 'critical' ? 'Memory almost full' : 'Memory is getting low',
      evidence: `About ${amount(available)} still available, an estimate`,
      meaning: 'Estimate: free + buff + cache. Shared memory in cache cannot be freed, so less may be left. Swapping or killed programs may follow.',
      check: 'Processes tab (key 3), sorted by memory. "free -h" shows the exact value under "available".',
      columns: ['free', 'buff', 'cache'],
    });
  }

  const free = (s: Sample): boolean => {
    const avail = availablePct(s, host);
    return avail !== null && avail >= LIMITS.availOkPct && (s.free / host.memTotalKiB) * 100 < LIMITS.freeLowPct;
  };
  if (sustained(free)) {
    out.push({
      id: 'free-low-ok',
      severity: 'ok',
      title: 'Little free memory is normal here',
      evidence: `free ${size(mid('free'))}, but about ${amount(available)} is available`,
      meaning: 'Linux uses spare memory as a cache for files and gives it back when programs need it.',
      check: 'Nothing to do. Judge memory by what is available, not by the free column.',
      columns: ['free', 'buff', 'cache'],
    });
  }

  if (mid('swpd') >= LIMITS.swapUsedMinKiB && samples.every((s) => s.si === 0 && s.so === 0)) {
    out.push({
      id: 'swap-idle-ok',
      severity: 'ok',
      title: 'Swap is used but quiet',
      evidence: `swpd ${size(mid('swpd'))}, si 0 and so 0 in all ${n} samples`,
      meaning: 'Data that was not needed was moved to swap earlier and stays there. That costs no speed now.',
      check: 'Nothing to do. Only si and so above 0 mean that swap slows things down.',
      columns: ['swpd', 'si', 'so'],
    });
  }

  // Activity far above this machine's own normal
  for (const [column, id] of [['cs', 'switching'], ['in', 'interrupts']] as const) {
    if (!baseline || !sustained((s) => unusual(column, s, host, baseline))) continue;
    const cs = column === 'cs';
    out.push({
      id,
      severity: sustained((s) => s.sy >= LIMITS.unusualKernelPct) ? 'warning' : 'info',
      title: cs ? 'Unusually many task switches' : 'Unusually many interrupts',
      evidence: `${column} ${mid(column)}/s, usual here is ${Math.round(baseline[column])}/s, sy ${mid('sy')}%`,
      meaning: cs
        ? 'The CPU changes between tasks far more often than usual. Often many short jobs, or threads that wait for each other.'
        : 'Hardware or timers interrupt the CPU far more often than usual. Often heavy network or disk traffic.',
      check: cs
        ? '"pidstat -w 1" (sysstat package) shows the switches per program.'
        : '"watch -n1 cat /proc/interrupts" shows which device the interrupts come from.',
      columns: [column, 'sy'],
    });
  }

  return out.sort((a, b) => RANK[a.severity] - RANK[b.severity]);
}

/** How bad one window is for a finding; only meant to compare windows with each other. */
export function strain(id: FindingId, samples: Sample[], host: Host): number {
  const of: Partial<Record<FindingId, (s: Sample) => number>> = {
    'cpu-overloaded': (s) => s.r,
    'kernel-heavy': (s) => s.sy,
    'disk-wait': (s) => s.b + (s.wa / 100) * coresOf(host),
    'swapping': (s) => s.si + s.so,
    'memory-low': (s) => -availableKiB(s),
    'switching': (s) => s.cs,
    'interrupts': (s) => s.in,
    'steal': (s) => s.st,
  };
  return mean(samples.map(of[id] ?? (() => 0)));
}

interface Point {
  t: number;
  y: number;
}

/** Least-squares line: rise per millisecond, and r2 as the quality of the fit. */
function fitLine(points: Point[]): { slope: number; r2: number } {
  const mt = mean(points.map((p) => p.t));
  const my = mean(points.map((p) => p.y));
  let tt = 0;
  let ty = 0;
  let yy = 0;
  for (const p of points) {
    tt += (p.t - mt) ** 2;
    ty += (p.t - mt) * (p.y - my);
    yy += (p.y - my) ** 2;
  }
  return tt > 0 && yy > 0 ? { slope: ty / tt, r2: (ty * ty) / (tt * yy) } : { slope: 0, r2: 0 };
}

/** The unbroken recording at the end of the series; empty when the series ends in a long hole. */
function lastRun(series: Series, value: (v: Values) => number): Point[] {
  const { buckets, bucketMs, fromMs } = series;
  const run: Point[] = [];
  // The slot of "now" may still be empty, so one empty slot at the end is always fine.
  let next = fromMs + buckets.length * bucketMs - bucketMs;
  for (let i = buckets.length - 1; i >= 0; i--) {
    const b = buckets[i];
    if (!b) continue;
    const t = fromMs + i * bucketMs;
    if (next - (t + bucketMs) > LIMITS.climbMaxGapMs) break;
    run.push({ t, y: value(b.avg) });
    next = t;
  }
  return run.reverse();
}

/** Finds memory that keeps growing. Looks at the last unbroken recording only. */
export function memoryTrend(series: Series, host: Host): Finding | null {
  const total = host.memTotalKiB;
  if (total <= 0) return null;
  const used = lastRun(series, (v) => total - availableKiB(v));
  const last = used.at(-1);
  const first = used[0];
  if (!first || !last) return null;
  const end = last.t + series.bucketMs;
  const minRise = Math.max((total * LIMITS.climbMinRisePct) / 100, LIMITS.climbMinRiseKiB);

  // The whole run first, then its end only: the climb may have started later.
  for (const length of [end - first.t, 2 * LIMITS.climbMinMs, LIMITS.climbMinMs]) {
    if (length < LIMITS.climbMinMs || length > end - first.t) continue;
    const points = used.filter((p) => p.t >= end - length);
    if (points.length < LIMITS.climbMinPoints) continue;
    const { slope, r2 } = fitLine(points);
    const rise = slope * length;
    if (rise < minRise || r2 < LIMITS.climbMinR2) continue;
    const recent = fitLine(points.filter((p) => p.t >= end - length / 3));
    if (recent.slope < slope * LIMITS.climbStillShare) continue;

    const fullMs = Math.max(0, total - last.y) / slope;
    return {
      id: 'memory-climbing',
      severity: fullMs < LIMITS.climbWarnMs ? 'warning' : 'info',
      title: 'Memory use keeps rising',
      evidence: `+${size(rise)} in ${formatDuration(length)}, full in about ${roughly(fullMs)} at this pace`,
      meaning: 'Memory in use grows steadily. A program may be loading a lot of data, or never gives memory back (a leak).',
      check: 'Processes tab (key 3), sorted by memory: look again after some minutes and see which program grows.',
      columns: ['free', 'buff', 'cache'],
    };
  }
  return null;
}

/** An estimate needs no exact minutes. */
function roughly(ms: number): string {
  if (ms < MIN) return '1 min';
  const step = ms < 10 * MIN ? MIN : 5 * MIN;
  return formatDuration(Math.round(ms / step) * step);
}

const PHRASES: Record<FindingId, string> = {
  'cpu-overloaded': 'CPU overloaded',
  'cpu-busy': 'CPU busy',
  'kernel-heavy': 'kernel very busy',
  'disk-wait': 'waiting for disk',
  'swapping': 'swapping',
  'memory-low': 'memory low',
  'memory-climbing': 'memory use rising',
  'switching': 'many task switches',
  'interrupts': 'many interrupts',
  'steal': 'CPU time taken by the host',
  'free-low-ok': '',
  'swap-idle-ok': '',
};
const VERDICT_MAX = 70;

/** One line for the top of the screen. The order of the findings does not matter. */
export function verdict(findings: Finding[]): { severity: Severity; text: string } {
  const sorted = findings.toSorted((a, b) => RANK[a.severity] - RANK[b.severity]);
  const severity = sorted[0]?.severity ?? 'ok';
  if (severity === 'ok') return { severity, text: 'Healthy: nothing is under pressure' };

  const relevant = severity === 'info' ? ['info'] : ['critical', 'warning'];
  const phrases = sorted.filter((f) => relevant.includes(f.severity)).map((f) => PHRASES[f.id]);
  const line = (shown: number): string => {
    const rest = phrases.length - shown;
    const text = (severity === 'info' ? 'No problem, but note: ' : '')
      + phrases.slice(0, shown).join(', ') + (rest ? ` and ${rest} more` : '');
    return text.charAt(0).toUpperCase() + text.slice(1);
  };
  let shown = phrases.length;
  while (shown > 1 && line(shown).length > VERDICT_MAX) shown--;
  return { severity, text: line(shown) };
}

export const COLUMN_HELP: Record<Column, { name: string; help: string }> = {
  r: { name: 'Running tasks', help: 'Tasks that run or wait for a core. Above the number of cores means a queue; far above means an overloaded CPU.' },
  b: { name: 'Blocked tasks', help: 'Tasks stuck until a disk or network drive answers. Should be 0 most of the time.' },
  swpd: { name: 'Swap used', help: 'Memory moved to swap, in KiB. High is harmless as long as si and so stay at 0.' },
  free: { name: 'Free memory', help: 'Memory that is not used at all, in KiB. Low is normal: Linux fills spare memory with cache.' },
  buff: { name: 'Buffers', help: 'Memory that holds disk block data, in KiB. The kernel gives it back when programs need it.' },
  cache: { name: 'Cache', help: 'Files kept in memory, in KiB. Mostly given back when needed. High is good, it saves disk reads.' },
  si: { name: 'Swap in', help: 'Memory read back from swap, in KiB/s. Above 0 again and again means that programs wait for it.' },
  so: { name: 'Swap out', help: 'Memory moved out to swap, in KiB/s. Above 0 again and again means that memory is too small.' },
  bi: { name: 'Disk read', help: 'Data read from disks, in KiB/s. High is only a problem together with a high b or wa.' },
  bo: { name: 'Disk write', help: 'Data written to disks, in KiB/s. Short bursts are normal. A problem only with a high b or wa.' },
  in: { name: 'Interrupts', help: 'Signals from hardware and timers, per second. Rises with network, disk and CPU load. Compare with your usual value.' },
  cs: { name: 'Task switches', help: 'How often the CPU changed from one task to another, per second. Compare with your usual value.' },
  us: { name: 'Programs', help: 'CPU time spent in programs, in % of all cores. High means that real work is being done.' },
  sy: { name: 'Kernel', help: 'CPU time spent in the kernel, in % of all cores. Above 30 and higher than us is unusual.' },
  id: { name: 'Idle', help: 'CPU time with nothing to do, in % of all cores. Near 0 means that the CPU is fully used.' },
  wa: { name: 'Waiting for disk', help: 'Idle time while a disk request was open, in % of all cores. With many cores a small value can already matter.' },
  st: { name: 'Stolen', help: 'CPU time that the host of a virtual machine gave to others, in %. Always 0 on real hardware.' },
  gu: { name: 'Guests', help: 'CPU time spent running virtual machines, in % of all cores. Older vmstat versions do not have this column.' },
};
