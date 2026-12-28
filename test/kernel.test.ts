// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { between, readCounters } from '../src/kernel.js';
import { VmstatParser } from '../src/parser.js';
import { COLUMNS, type Values } from '../src/types.js';
import { tempDir } from './helpers.js';

const CLI = fileURLToPath(new URL('../src/cli.js', import.meta.url));

test('counters become values per second and shares of the time', (t) => {
  const root = tempDir(t);
  const read = (atMs: number, stat: string, vm: string): ReturnType<typeof readCounters> => {
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, 'stat'), stat);
    writeFileSync(join(root, 'vmstat'), vm);
    writeFileSync(join(root, 'meminfo'), 'MemTotal: 9 kB\nMemFree:  100 kB\nBuffers: 20 kB\nCached:  300 kB\n'
      + 'SwapCached: 7 kB\nSwapTotal: 50 kB\nSwapFree: 40 kB\nSReclaimable: 5 kB\n');
    return readCounters(atMs, root);
  };
  const a = read(1000, 'cpu  100 0 50 1000 10 0 0 0 0 0\ncpu0 1 1 1 1\nintr 500 1 2 3\nctxt 900\nprocs_running 1\nprocs_blocked 0\n',
    'pgpgin 10\npgpgout 20\npswpin 1\npswpout 2\n');
  // 200 ticks later: 60 user (20 of them a guest), 20 nice, 10 system, 5 irq, 5 softirq, 80 idle, 12 iowait, 8 steal
  const b = read(3000, 'cpu  160 20 60 1080 22 5 5 8 20 0\ncpu0 1 1 1 1\nintr 2500 1 2 3\nctxt 4900\nprocs_running 4\nprocs_blocked 2\n',
    'pgpgin 2010\npgpgout 20\npswpin 11\npswpout 2\n');
  assert.deepEqual(between(a, b, 4), {
    r: 3, b: 2, swpd: 10, free: 100, buff: 20, cache: 305, si: 20, so: 0, bi: 1000, bo: 0, in: 1000, cs: 2000,
    us: 30, sy: 10, id: 40, wa: 6, st: 4, gu: 10,
  });
  const back = between(b, { ...a, atMs: 4000 }, 4);
  assert.ok(Object.values(back).every((v) => v !== null && v >= 0), 'a counter that goes back gives no negative values');
});

/** Sums over some seconds, because the two programs do not start at the same moment. */
async function collect(command: string, args: string[], lines: number): Promise<Values[]> {
  const child = spawn(command, args, { stdio: ['ignore', 'pipe', 'inherit'] });
  const parser = new VmstatParser();
  let text = '';
  child.stdout.on('data', (d) => {
    text += d;
    if (text.split('\n').length > lines + 2) child.kill();
  });
  await once(child, 'close');
  return text.split('\n').map((l) => parser.parse(l)).filter((v) => v !== null).slice(0, lines);
}

test('the numbers are those of the real vmstat', async (t) => {
  // Something to measure: one busy core, and data that is written.
  const busy = spawn('sh', ['-c', 'while :; do dd if=/dev/zero of=/tmp/load bs=64k count=200 conv=fsync 2>/dev/null; done']);
  t.after(() => busy.kill('SIGKILL'));
  const [real, own] = await Promise.all([
    collect('vmstat', ['-n', '-w', '-y', '1'], 6), collect(process.execPath, [CLI, 'sample'], 6),
  ]);
  assert.equal(own.length, 6);
  const mean = (rows: Values[], c: (typeof COLUMNS)[number]): number => rows.reduce((n, v) => n + (v[c] ?? 0), 0) / rows.length;
  for (const c of ['us', 'sy', 'id', 'wa', 'st', 'gu'] as const) {
    assert.ok(Math.abs(mean(real, c) - mean(own, c)) <= 5, `${c}: ${mean(real, c)} and ${mean(own, c)}`);
  }
  for (const c of ['free', 'buff', 'cache', 'swpd'] as const) {
    assert.ok(Math.abs(mean(real, c) - mean(own, c)) <= Math.max(1000, mean(real, c) * 0.05), `${c}: ${mean(real, c)} and ${mean(own, c)}`);
  }
  for (const c of ['in', 'cs', 'bo'] as const) {
    assert.ok(Math.abs(mean(real, c) - mean(own, c)) <= Math.max(2000, mean(real, c) * 0.4), `${c}: ${mean(real, c)} and ${mean(own, c)}`);
  }
});
