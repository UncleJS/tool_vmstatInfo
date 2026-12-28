// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { VmstatParser } from './parser.js';
import { Store } from './store.js';
import { formatUtc } from './timefmt.js';
import type { Host } from './types.js';

const HOUR = 3_600_000;
/** vmstat prints every second; this much silence means that it hangs. */
const SILENCE_MS = 30_000;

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
  /** For tests: another program that prints vmstat output. */
  command?: [string, ...string[]];
  log?: (line: string) => void;
}

/** Records until SIGTERM/SIGINT (resolves 0) or until vmstat ends by itself (resolves 1). */
export function record(opts: RecorderOptions): Promise<number> {
  const log = opts.log ?? ((line: string) => console.log(`${formatUtc(Date.now())} ${line}`));
  const [cmd, ...args] = opts.command ?? ['vmstat', '-n', '-w', '-y', '1'];
  const store = Store.openWriter(opts.dbPath);
  const parser = new VmstatParser();

  const housekeeping = (): void => {
    const now = Date.now();
    store.setHost(readHost(), now);
    const gone = store.expire(now - opts.keepDays * 24 * HOUR);
    if (gone) log(`deleted ${gone} samples older than ${opts.keepDays} days`);
  };

  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, LC_ALL: 'C' } });
    let stopping = false;
    let failed = false;
    const fail = (why: string): void => {
      log(`ERROR: ${why}`);
      failed = true;
      child.kill();
    };
    const guard = (what: string, fn: () => void): void => {
      try {
        fn();
      } catch (e) {
        if (!failed) fail(`${what}: ${(e as Error).message}`);
      }
    };
    const stop = (): void => {
      stopping = true;
      child.kill();
    };
    const watchdog = setTimeout(() => fail(`no output from ${cmd} for ${SILENCE_MS / 1000} s`), SILENCE_MS);
    const hourly = setInterval(() => guard('housekeeping', housekeeping), HOUR);
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);

    child.on('error', (e) => {
      log(`ERROR: cannot run ${cmd}: ${e.message}`);
      finish(1);
    });
    createInterface({ input: child.stdout }).on('line', (line) => {
      watchdog.refresh();
      if (failed) return;
      guard('cannot store a sample', () => {
        const values = parser.parse(line);
        if (values) store.insert({ t: Date.now(), ...values });
      });
    });
    child.on('close', (code) => {
      if (!stopping && !failed) log(`ERROR: ${cmd} ended with code ${code}`);
      finish(stopping && !failed ? 0 : 1);
    });

    let finished = false;
    const finish = (code: number): void => {
      if (finished) return;
      finished = true;
      clearTimeout(watchdog);
      clearInterval(hourly);
      process.off('SIGTERM', stop);
      process.off('SIGINT', stop);
      store.close();
      log(code === 0 ? 'stopped' : 'stopped after an error');
      resolve(code);
    };

    guard('housekeeping', housekeeping);
    log(`recording to ${opts.dbPath}, keeping ${opts.keepDays} days`);
  });
}
