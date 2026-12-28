// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { top, type Proc } from '../procs.js';
import type { Finding } from '../types.js';
import type { Row } from './chart.js';
import { cut, kib } from './format.js';
import type { Theme } from './theme.js';

export const NOT_LIVE = 'Processes are not recorded, only shown live. Press l for live.';

const pct = (v: number): string => (v < 9.95 ? v.toFixed(1) : String(Math.round(v)));

export function processTable(
  procs: Proc[], by: 'cpu' | 'rssKiB', withCommand: (p: Proc) => Proc, t: Theme, width: number, rows: number,
): Row[] {
  const title = by === 'cpu' ? 'Top by CPU (100% = one core)' : 'Top by memory';
  const out: Row[] = [
    [{ s: title, bold: true }],
    [{ s: `${'PID'.padStart(8)} ${'CPU%'.padStart(6)} ${'MEM'.padStart(5)} S command`.padEnd(width), fg: t.muted, bg: t.bar }],
  ];
  for (const p of top(procs, by, rows - out.length).map(withCommand)) {
    const strong = (is: boolean): string => (is ? t.ink : t.muted);
    out.push([
      { s: String(p.pid).padStart(8), fg: t.muted },
      { s: ` ${pct(p.cpu).padStart(6)}`, fg: strong(by === 'cpu') },
      { s: ` ${kib(p.rssKiB).padStart(5)}`, fg: strong(by === 'rssKiB') },
      { s: ` ${p.state} `, fg: t.muted },
      { s: cut(p.command, width - 24) },
    ]);
  }
  if (out.length === 2) out.push([{ s: 'nothing yet', fg: t.muted }]);
  return out;
}

/** Processes with the same name as one, e.g. the many parts of a browser or a build. */
export function byName(procs: Proc[]): { name: string; count: number; cpu: number; rssKiB: number }[] {
  const groups = new Map<string, { name: string; count: number; cpu: number; rssKiB: number }>();
  for (const p of procs) {
    const g = groups.get(p.name) ?? { name: p.name, count: 0, cpu: 0, rssKiB: 0 };
    g.count++;
    g.cpu += p.cpu;
    g.rssKiB += p.rssKiB;
    groups.set(p.name, g);
  }
  return [...groups.values()];
}

/** Which processes most likely belong to a finding; empty when there is nothing sensible to name. */
export function suspects(f: Finding, procs: Proc[]): string {
  type Group = ReturnType<typeof byName>[number];
  const biggest = (by: 'cpu' | 'rssKiB', least: number): Group[] =>
    byName(procs).filter((g) => g[by] >= least).sort((a, b) => b[by] - a[by]).slice(0, 3);
  const names = (list: Group[], show: (g: Group) => string): string =>
    list.map((g) => `${g.name}${g.count > 1 ? ` (${g.count})` : ''} ${show(g)}`).join(', ');
  switch (f.id) {
    case 'cpu-overloaded':
    case 'cpu-busy':
    case 'kernel-heavy': {
      const list = biggest('cpu', 5);
      return list.length ? `Busiest now: ${names(list, (p) => `${pct(p.cpu)}%`)}` : '';
    }
    case 'memory-low':
    case 'memory-climbing':
    case 'swapping':
      return procs.length ? `Biggest now: ${names(biggest('rssKiB', 1), (p) => kib(p.rssKiB))}` : '';
    case 'disk-wait': {
      const list = procs.filter((p) => p.state === 'D').slice(0, 4);
      return list.length ? `Waiting for disk now: ${list.map((p) => p.name).join(', ')}` : '';
    }
    default:
      return '';
  }
}
