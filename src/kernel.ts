// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

// The numbers of `vmstat -n -w -y 1`, read from the kernel in the same way. For machines without
// vmstat, or with an old one.
import { readFileSync } from 'node:fs';
import { pageKiB } from './procs.js';
import { COLUMNS, type Values } from './types.js';

/** What the kernel has counted since the start of the machine, and what is true right now. */
export interface Counters {
  atMs: number;
  /** user, nice, system, idle, iowait, irq, softirq, steal, guest, guest_nice */
  cpu: number[];
  interrupts: number;
  switches: number;
  running: number;
  blocked: number;
  pagesIn: number;
  pagesOut: number;
  swapIn: number;
  swapOut: number;
  memory: { swpd: number; free: number; buff: number; cache: number };
}

export function readCounters(atMs = performance.now(), root = '/proc'): Counters {
  const table = (file: string): Map<string, number[]> => new Map(
    readFileSync(`${root}/${file}`, 'utf8').split('\n').map((line) => {
      const [name = '', ...values] = line.split(/[:\s]+/);
      return [name, values.map(Number)];
    }),
  );
  const [stat, vm, mem] = [table('stat'), table('vmstat'), table('meminfo')];
  const one = (from: Map<string, number[]>, name: string): number => from.get(name)?.[0] ?? 0;
  return {
    atMs,
    cpu: Array.from({ length: 10 }, (_, i) => stat.get('cpu')?.[i] || 0),
    interrupts: one(stat, 'intr'),
    switches: one(stat, 'ctxt'),
    running: Math.max(0, one(stat, 'procs_running') - 1), // without this program itself
    blocked: one(stat, 'procs_blocked'),
    pagesIn: one(vm, 'pgpgin'),
    pagesOut: one(vm, 'pgpgout'),
    swapIn: one(vm, 'pswpin'),
    swapOut: one(vm, 'pswpout'),
    memory: {
      swpd: one(mem, 'SwapTotal') - one(mem, 'SwapFree'),
      free: one(mem, 'MemFree'),
      buff: one(mem, 'Buffers'),
      cache: one(mem, 'Cached') + one(mem, 'SReclaimable'),
    },
  };
}

/** One vmstat line: what happened between two readings. */
export function between(a: Counters, b: Counters, pageSizeKiB: number): Values {
  const seconds = Math.max(0.001, (b.atMs - a.atMs) / 1000);
  // Some counters can go back a little, e.g. iowait.
  const rate = (from: number, to: number): number => Math.round(Math.max(0, to - from) / seconds);
  const [user, nice, system, idle, iowait, irq, softirq, steal, guest, guestNice] =
    b.cpu.map((v, i) => Math.max(0, v - (a.cpu[i] ?? 0))) as [number, number, number, number, number, number, number, number, number, number];
  const gu = guest + guestNice;
  const us = Math.max(0, user + nice - gu); // the kernel counts guests as user time too
  const sy = system + irq + softirq;
  const total = us + sy + idle + iowait + steal + gu;
  const share = (v: number): number => (total > 0 ? Math.round((v / total) * 100) : 0);
  return {
    r: b.running, b: b.blocked, ...b.memory,
    si: rate(a.swapIn * pageSizeKiB, b.swapIn * pageSizeKiB),
    so: rate(a.swapOut * pageSizeKiB, b.swapOut * pageSizeKiB),
    bi: rate(a.pagesIn, b.pagesIn), bo: rate(a.pagesOut, b.pagesOut),
    in: rate(a.interrupts, b.interrupts), cs: rate(a.switches, b.switches),
    us: share(us), sy: share(sy), id: total > 0 ? share(idle) : 100, wa: share(iowait), st: share(steal), gu: share(gu),
  };
}

/** Prints a line every second, like vmstat, until nobody reads it any more. */
export function printSamples(): Promise<number> {
  return new Promise((resolve) => {
    const page = pageKiB('/proc');
    let last = readCounters();
    process.stdout.on('error', () => resolve(0));
    process.stdout.write(`${COLUMNS.join(' ')}\n`);
    setInterval(() => {
      const now = readCounters();
      const values = between(last, now, page);
      last = now;
      process.stdout.write(`${COLUMNS.map((c) => values[c]).join(' ')}\n`);
    }, 1000);
  });
}
