// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { readFileSync, readdirSync } from 'node:fs';

export interface Proc {
  pid: number;
  name: string;
  command: string;
  state: string;
  /** Share of one core, like top: 250 means two and a half cores. */
  cpu: number;
  rssKiB: number;
}

interface Raw {
  pid: number;
  name: string;
  state: string;
  ticks: number;
  start: number;
  rssPages: number;
}

/** Fields of /proc/<pid>/stat. The name is in brackets and may itself contain brackets and spaces. */
export function parseStat(text: string): Raw | null {
  const open = text.indexOf('(');
  const close = text.lastIndexOf(')');
  if (open < 0 || close < open) return null;
  const f = text.slice(close + 2).trim().split(' '); // f[0] is field 3, the state
  if (f.length < 22) return null;
  return {
    pid: Number(text.slice(0, open)),
    name: text.slice(open + 1, close),
    state: f[0] as string,
    ticks: Number(f[11]) + Number(f[12]),
    start: Number(f[19]),
    rssPages: Number(f[21]),
  };
}

/**
 * Control characters in a process name must not reach the terminal, nor invisible ones that
 * reorder the text or join emoji: terminals do not agree on the width of those.
 */
export function printable(s: string): string {
  return s.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').trim();
}

const TICKS_PER_SECOND = 100; // USER_HZ, fixed at 100 on every architecture Node supports

/** Memory pages are bigger than 4 KiB on some ARM machines. */
export function pageKiB(root: string): number {
  try {
    return Number(/^KernelPageSize:\s+(\d+) kB/m.exec(readFileSync(`${root}/self/smaps`, 'utf8'))?.[1] ?? 4);
  } catch {
    return 4;
  }
}

/** Samples /proc; CPU use is the difference between two calls, so the first call returns 0 %. */
export class ProcSampler {
  #last = new Map<number, { ticks: number; start: number }>();
  #lastAt = 0;
  #root: string;
  #pageKiB: number;

  constructor(root = '/proc') {
    this.#root = root;
    this.#pageKiB = pageKiB(root);
  }

  sample(now = performance.now()): Proc[] {
    const seen = new Map<number, { ticks: number; start: number }>();
    const seconds = (now - this.#lastAt) / 1000;
    const out: Proc[] = [];
    for (const entry of readdirSync(this.#root)) {
      if (!/^\d+$/.test(entry)) continue;
      let raw: Raw | null;
      try {
        raw = parseStat(readFileSync(`${this.#root}/${entry}/stat`, 'utf8'));
      } catch {
        continue; // it ended in the meantime
      }
      if (!raw) continue;
      seen.set(raw.pid, { ticks: raw.ticks, start: raw.start });
      const before = this.#last.get(raw.pid);
      const same = before !== undefined && before.start === raw.start;
      const cpu = same && seconds > 0 ? ((raw.ticks - before.ticks) / TICKS_PER_SECOND / seconds) * 100 : 0;
      out.push({
        pid: raw.pid,
        name: printable(raw.name),
        command: '',
        state: raw.state,
        cpu: Math.max(0, cpu),
        rssKiB: raw.rssPages * this.#pageKiB,
      });
    }
    this.#last = seen;
    this.#lastAt = now;
    return out;
  }

  /** The full command line; only read for the few processes that are shown. */
  withCommand(p: Proc): Proc {
    let command = '';
    try {
      command = printable(readFileSync(`${this.#root}/${p.pid}/cmdline`, 'utf8'));
    } catch {
      // it ended, or it belongs to the kernel
    }
    return { ...p, command: command || `[${p.name}]` };
  }
}

export function top(procs: Proc[], by: 'cpu' | 'rssKiB', n: number): Proc[] {
  return procs.filter((p) => p[by] > 0).sort((a, b) => b[by] - a[by] || a.pid - b.pid).slice(0, n);
}
