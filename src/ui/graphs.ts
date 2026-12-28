// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

// The graphs of the overview: which numbers, which colours, which scale.
import { formatDateTime, formatTime } from '../timefmt.js';
import { availableKiB, busyOf, type Bucket, type Host, type Sample, type Series, type Values } from '../types.js';
import { axis, spark, stack, type Row } from './chart.js';
import { count, kib, niceKib, niceMax } from './format.js';
import type { Theme } from './theme.js';

/** Room for labels like "1000M", and a space. */
export const AXIS = 6;

interface Part {
  name: string;
  /** vmstat's own name, for when there is little room. */
  short: string;
  color: string;
  of: (v: Values) => number;
  show: (v: number) => string;
  /** Only in the legend when there is some of it. */
  rare?: boolean;
}

interface Graph {
  title: string;
  now: string;
  peak: string;
  parts: Part[];
  max: number;
  marks: { value: number; label: string }[];
  reference?: number;
}

function peakOf(series: Series, of: (b: Bucket) => number): number {
  return series.buckets.reduce((m, b) => (b ? Math.max(m, of(b)) : m), 0);
}

/** One entry per column. A very wide screen has more columns than there are time slots. */
function spread<T>(slots: T[], columns: number): T[] {
  if (slots.length === 0 || slots.length >= columns) return slots;
  return Array.from({ length: columns }, (_, i) => slots[Math.floor((i * slots.length) / columns)] as T);
}

function draw(g: Graph, series: Series, current: Sample | null, t: Theme, width: number, height: number): Row[] {
  const parts = g.parts.filter((p) => !p.rare || peakOf(series, (b) => p.of(b.max)) > 0);
  const legend = (gap: string, name: 'name' | 'short', numbers = true): Row => [
    { s: g.title, bold: true },
    { s: g.now && ` ${g.now}` },
    ...parts.flatMap((p): Row => [
      { s: `${gap}■`, fg: p.color }, { s: ` ${p[name]}`, fg: t.muted },
      { s: current && numbers ? ` ${p.show(p.of(current))}` : '' },
    ]),
  ];
  const lengthOf = (r: Row): number => r.reduce((n, p) => n + p.s.length, 0);
  const titles = [legend('  ', 'name'), legend(' ', 'name'), legend(' ', 'short'), legend(' ', 'short', false)];
  const title = titles.find((x) => lengthOf(x) <= width) ?? (titles.at(-1) as Row);
  const used = lengthOf(title);
  if (used + g.peak.length + 3 <= width) title.push({ s: `  ${g.peak}`, fg: t.muted });
  const plot = stack({
    columns: spread(series.buckets, width - AXIS).map((b) => (b ? g.parts.map((p) => p.of(b.avg)) : null)),
    colors: g.parts.map((p) => p.color),
    max: g.max,
    height: height - 1,
    reference: g.reference,
    grid: t.grid,
    referenceColor: t.muted,
  });
  const labels = axis(g.marks, g.max, height - 1, AXIS - 1);
  return [title, ...plot.map((row, i): Row => [{ s: `${labels[i]} `, fg: t.muted }, ...row])];
}

export function cpuGraph(s: Series, now: Sample | null, t: Theme, width: number, height: number): Row[] {
  const pct = (v: number): string => String(Math.round(v));
  return draw({
    title: 'CPU',
    now: now ? `${pct(busyOf(now))}%` : '-',
    peak: `peak ${pct(peakOf(s, (b) => b.peak.busy))}%`,
    parts: [
      { name: 'user', short: 'us', color: t.series.blue, of: (v) => v.us, show: pct },
      { name: 'sys', short: 'sy', color: t.series.orange, of: (v) => v.sy, show: pct },
      { name: 'wait', short: 'wa', color: t.series.aqua, of: (v) => v.wa, show: pct },
      { name: 'stolen', short: 'st', color: t.series.yellow, of: (v) => v.st, show: pct, rare: true },
      { name: 'guest', short: 'gu', color: t.series.magenta, of: (v) => v.gu ?? 0, show: pct, rare: true },
    ],
    max: 100,
    marks: [{ value: 0, label: '0' }, { value: 50, label: '50' }, { value: 100, label: '100%' }],
  }, s, now, t, width, height);
}

export function queueGraph(s: Series, now: Sample | null, host: Host, t: Theme, width: number, height: number): Row[] {
  const top = peakOf(s, (b) => b.avg.r + b.avg.b);
  const least = Math.ceil(host.cores * 1.5);
  const max = top <= least ? least : niceMax(top);
  return draw({
    title: 'Tasks',
    now: '',
    peak: `peak ${peakOf(s, (b) => b.peak.tasks)}, ${host.cores} cores`,
    parts: [
      { name: 'want CPU', short: 'r', color: t.series.blue, of: (v) => v.r, show: count },
      { name: 'blocked', short: 'b', color: t.series.orange, of: (v) => v.b, show: count },
    ],
    max,
    marks: [{ value: host.cores, label: String(host.cores) }, { value: 0, label: '0' }, { value: max, label: count(max) }],
    reference: host.cores,
  }, s, now, t, width, height);
}

export function memoryGraph(s: Series, now: Sample | null, host: Host, t: Theme, width: number, height: number): Row[] {
  const total = Math.max(1, host.memTotalKiB);
  const used = (v: Values): number => Math.max(0, total - availableKiB(v));
  return draw({
    title: 'Memory',
    now: '',
    peak: `of ${kib(total)}`,
    parts: [
      { name: 'programs', short: 'used', color: t.series.blue, of: used, show: kib },
      { name: 'cache', short: 'cache', color: t.series.orange, of: (v) => v.buff + v.cache, show: kib },
    ],
    max: total,
    marks: [{ value: 0, label: '0' }, { value: total / 2, label: kib(total / 2) }, { value: total, label: kib(total) }],
  }, s, now, t, width, height);
}

/** Start of the last `length` columns in a row without any value, or -1. */
function quietPlace(values: (number | null)[], length: number): number {
  for (let at = values.length - length; at >= 0; at--) {
    if (values.slice(at, at + length).every((v) => !v)) return at;
  }
  return -1;
}

/** Disk traffic, with swapping as a separate line: swap traffic is already part of the disk numbers. */
export function ioGraph(s: Series, now: Sample | null, t: Theme, width: number, height: number): Row[] {
  const max = niceKib(peakOf(s, (b) => b.avg.bi + b.avg.bo));
  const graph = draw({
    title: 'Disk/s',
    now: '',
    peak: `peak ${kib(peakOf(s, (b) => b.peak.disk))}`,
    parts: [
      { name: 'read', short: 'bi', color: t.series.blue, of: (v) => v.bi, show: kib },
      { name: 'write', short: 'bo', color: t.series.orange, of: (v) => v.bo, show: kib },
    ],
    max,
    marks: [{ value: 0, label: '0' }, { value: max, label: kib(max) }],
  }, s, now, t, width, height - 1);
  const peak = peakOf(s, (b) => b.peak.swap);
  const top = peakOf(s, (b) => b.avg.si + b.avg.so);
  const swap: Row = [{ s: 'swap'.padEnd(AXIS), fg: t.muted }];
  if (peak === 0) swap.push({ s: 'no swapping in this window', fg: t.muted });
  else {
    const values = spread(s.buckets, width - AXIS).map((b) => (b ? b.avg.si + b.avg.so : null));
    const label = ` peak ${kib(peak)}/s `;
    const line = (part: (number | null)[]): Row => spark(part, top, t.series.aqua, t.grid);
    // Only where nothing is hidden by it, so the line stays below the graph that it belongs to.
    const at = quietPlace(values, label.length);
    if (at < 0) swap.push(...line(values));
    else swap.push(...line(values.slice(0, at)), { s: label, fg: t.muted }, ...line(values.slice(at + label.length)));
  }
  return [...graph, swap];
}

/** Times below a graph: start on the left, end on the right. The last slot may not be over yet. */
export function timeAxis(s: Series, untilMs: number, t: Theme, width: number): Row {
  const room = width - AXIS;
  const left = formatDateTime(s.fromMs);
  const endMs = Math.min(untilMs, s.fromMs + s.bucketMs * s.buckets.length);
  const right = room >= 42 ? formatDateTime(endMs) : formatTime(endMs);
  return [{ s: ' '.repeat(AXIS) + left + right.padStart(Math.max(1, room - left.length)), fg: t.muted }];
}
