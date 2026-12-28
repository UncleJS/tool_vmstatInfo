// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseStat, printable, ProcSampler, top } from '../src/procs.js';
import { tempDir } from './helpers.js';

function stat(pid: number, name: string, ticks: number, start = 50, rss = 1000, state = 'S'): string {
  // fields 3..24 of /proc/<pid>/stat
  return `${pid} (${name}) ${state} 1 1 1 0 -1 4194560 0 0 0 0 ${ticks - 5} 5 0 0 20 0 1 0 ${start} 1000000 ${rss} 0 0\n`;
}

test('names with brackets and spaces do not shift the fields', () => {
  assert.deepEqual(parseStat(stat(7, 'a) R (b c', 12, 50, 3, 'D')),
    { pid: 7, name: 'a) R (b c', state: 'D', ticks: 12, start: 50, rssPages: 3 });
  assert.equal(parseStat('nonsense'), null);
  assert.equal(parseStat('1 (x) S 1 2'), null);
});

test('control characters never reach the terminal', () => {
  assert.equal(printable('a\u0000b\u001b[31mc\u009b2J\n'), 'a b [31mc 2J');
  assert.equal(printable('x\u202egpj.exe\u2028y'), 'x gpj.exe y');
  assert.equal(printable('\u{1f469}\u200d\u{1f467} 中文 é'), '\u{1f469} \u{1f467} 中文 é');
});

test('CPU use is the difference between two readings; a reused pid starts at zero', (t) => {
  const root = tempDir(t);
  const put = (pid: number, text: string, cmd = ''): void => {
    mkdirSync(join(root, String(pid)), { recursive: true });
    writeFileSync(join(root, String(pid), 'stat'), text);
    writeFileSync(join(root, String(pid), 'cmdline'), cmd);
  };
  put(1, stat(1, 'busy', 1000), 'busy\0--now\0');
  put(2, stat(2, 'reused', 5000, 50));
  mkdirSync(join(root, '3')); // ended: no stat file
  mkdirSync(join(root, 'sys'));
  const s = new ProcSampler(root);
  assert.deepEqual(s.sample(1000).map((p) => p.cpu), [0, 0]);
  put(1, stat(1, 'busy', 1300));
  put(2, stat(2, 'reused', 9000, 99));
  const [a, b] = s.sample(3000);
  assert.equal(a?.cpu, 150);
  assert.equal(a?.rssKiB, 4000);
  assert.equal(b?.cpu, 0);
  put(1, stat(1, 'busy', 1300), 'busy\0--now\0');
  assert.equal(s.withCommand(a!).command, 'busy --now');
  assert.equal(s.withCommand(b!).command, '[reused]');
  assert.deepEqual(top([a!, b!], 'cpu', 5).map((p) => p.pid), [1]);
});

test('memory follows the page size of the machine', (t) => {
  const root = tempDir(t);
  mkdirSync(join(root, '1'));
  writeFileSync(join(root, '1', 'stat'), stat(1, 'a', 10));
  mkdirSync(join(root, 'self'));
  writeFileSync(join(root, 'self', 'smaps'), '0-1 r--p\nSize: 128 kB\nKernelPageSize:       64 kB\n');
  assert.equal(new ProcSampler(root).sample()[0]?.rssKiB, 64_000);
});
