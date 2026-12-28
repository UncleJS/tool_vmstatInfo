// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { VmstatParser } from './parser.js';
import { isDamaged, setAside, Store } from './store.js';
import { formatUtc } from './timefmt.js';
import type { Host, Values } from './types.js';

const SECOND = 1000;
const HOUR = 3600 * SECOND;
const DAY = 24 * HOUR;
const EXPIRE_BATCH = 10_000;

export function readHost(read: (path: string) => string = (p) => readFileSync(p, 'utf8')): Host {
  const meminfo = read('/proc/meminfo');
  const kib = (key: string): number => Number(new RegExp(`^${key}:\\s+(\\d+) kB`, 'm').exec(meminfo)?.[1] ?? 0);
  return {
    cores: read('/proc/stat').match(/^cpu\d+ /gm)?.length ?? 1,
    memTotalKiB: kib('MemTotal'),
    swapTotalKiB: kib('SwapTotal'),
  };
}

export interface RecorderOptions {
  dbPath: string;
  keepDays: number;
  log?: (line: string) => void;
  /** The rest is for tests. */
  command?: [string, ...string[]];
  /** vmstat prints every second; this long without a usable line means that it hangs. */
  silenceMs?: number;
  /** Time that vmstat gets to end by itself. */
  graceMs?: number;
  /** Without recent samples, old ones are first deleted this long after the start: the clock can still be wrong. */
  firstExpiryMs?: number;
}

/**
 * Times for lines that arrived together, e.g. after the disk had blocked the recorder:
 * one second apart, the last one now, and never the same time twice.
 */
export function sampleTimes(count: number, nowMs: number, lastMs: number): number[] {
  const out: number[] = [];
  let last = lastMs;
  for (let i = 0; i < count; i++) {
    let t = nowMs - (count - 1 - i) * SECOND;
    // Much earlier than the last one: the clock was set back, so there is nothing to keep apart.
    if (t <= last && last - t < (count + 1) * SECOND) t = last + 1;
    out.push(t);
    last = t;
  }
  return out;
}

/** Records until SIGTERM/SIGINT (resolves 0) or until something is wrong (resolves 1). */
export function record(opts: RecorderOptions): Promise<number> {
  const log = opts.log ?? ((line: string) => console.log(`${formatUtc(Date.now())}  ${line}`));
  const [cmd, ...args] = opts.command ?? ['vmstat', '-n', '-w', '-y', '1'];
  const silenceMs = opts.silenceMs ?? 30 * SECOND;
  const graceMs = opts.graceMs ?? 2 * SECOND;

  /** The data stays available for a repair, and the next start can record again. */
  const replaceDamaged = (): void => {
    try {
      log(`the damaged database is now ${setAside(opts.dbPath)}; the next start creates a new one`);
    } catch (e) {
      log(`ERROR: cannot rename the damaged database: ${(e as Error).message}`);
    }
  };

  let store: Store;
  try {
    store = Store.openWriter(opts.dbPath);
  } catch (e) {
    log(`ERROR: cannot open ${opts.dbPath}: ${(e as Error).message}`);
    if (isDamaged(e)) replaceDamaged();
    return Promise.resolve(1);
  }

  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, LC_ALL: 'C' } });
    const parser = new VmstatParser();
    const timers: NodeJS.Timeout[] = [];
    let queue: Values[] = [];
    let lastMs = 0;
    let stopping = false;
    let finished = false;

    const finish = (code: number, damaged = false): void => {
      if (finished) return;
      finished = true;
      clearTimeout(watchdog);
      for (const t of timers) clearTimeout(t);
      process.off('SIGTERM', stop);
      process.off('SIGINT', stop);
      // Do not wait for a vmstat that hangs in the kernel.
      child.stdout.destroy();
      child.unref();
      try {
        store.close();
      } catch (e) {
        log(`ERROR: cannot close the database: ${(e as Error).message}`);
      }
      if (damaged) replaceDamaged();
      log(code === 0 ? 'stopped' : 'stopped after an error');
      resolve(code);
    };
    const fail = (why: string, damaged = false): void => {
      if (finished) return;
      log(`ERROR: ${why}`);
      child.kill('SIGKILL');
      finish(1, damaged);
    };
    const guard = (what: string, fn: () => void): void => {
      try {
        fn();
      } catch (e) {
        fail(`${what}: ${(e as Error).message}`, isDamaged(e));
      }
    };
    const stop = (): void => {
      stopping = true;
      child.kill();
      timers.push(setTimeout(() => {
        child.kill('SIGKILL');
        finish(0);
      }, graceMs));
    };
    const watchdog = setTimeout(() => fail(`no usable output from ${cmd} for ${silenceMs / SECOND} s`), silenceMs);
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);

    const flush = (): void => {
      const lines = queue;
      queue = [];
      if (finished || lines.length === 0) return;
      guard('cannot store a sample', () => {
        const times = sampleTimes(lines.length, Date.now(), lastMs);
        lines.forEach((values, i) => store.insert({ t: times[i] as number, ...values }));
        lastMs = times.at(-1) as number;
        watchdog.refresh();
      });
    };
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (finished) return;
      guard('cannot read vmstat', () => {
        const values = parser.parse(line);
        if (values) {
          if (queue.push(values) === 1) setImmediate(flush);
        } else if (parser.skipped === 1) log(`cannot use this line of ${cmd}: ${line.slice(0, 200)}`);
      });
    });
    child.on('error', (e) => fail(`cannot run ${cmd}: ${e.message}`));
    child.on('close', (code, signal) => {
      flush();
      if (stopping) finish(0);
      else fail(`${cmd} ended with ${signal ?? `code ${code}`}`);
    });

    /** In small steps, so that samples are still stored when there is a lot to delete. */
    const expire = async (): Promise<void> => {
      const before = Date.now() - opts.keepDays * DAY;
      let gone = 0;
      let n = EXPIRE_BATCH;
      while (n === EXPIRE_BATCH && !finished) {
        n = 0;
        guard('cannot delete old samples', () => {
          n = store.expire(before, EXPIRE_BATCH);
        });
        gone += n;
        await nextTurn();
      }
      if (gone) log(`deleted ${gone} samples older than ${opts.keepDays} days`);
    };
    const updateHost = (): void => guard('cannot store the host data', () => store.setHost(readHost(), Date.now()));
    /** A clock that is ahead would delete everything, but then the last sample looks old. */
    const plausible = (): boolean => {
      const now = Date.now();
      return now - (store.extent(now)?.lastMs ?? 0) < DAY;
    };
    timers.push(setInterval(() => {
      updateHost();
      void expire();
    }, HOUR));

    updateHost();
    if (!finished) {
      guard('cannot read the last sample', () => {
        timers.push(setTimeout(() => void expire(), plausible() ? 0 : opts.firstExpiryMs ?? 600 * SECOND));
      });
    }
    if (!finished) log(`recording to ${opts.dbPath}, keeping ${opts.keepDays} days`);
  });
}
