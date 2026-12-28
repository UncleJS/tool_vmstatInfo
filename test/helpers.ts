// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { Host, Sample } from '../src/types.js';

export const GIB = 1024 * 1024;
export const HOST: Host = { cores: 12, memTotalKiB: 28 * GIB, swapTotalKiB: 14 * GIB };

export function sample(t: number, over: Partial<Sample> = {}): Sample {
  return {
    t, r: 1, b: 0, swpd: 0, free: 3 * GIB, buff: 7516, cache: 20 * GIB, si: 0, so: 0, bi: 0, bo: 100,
    in: 4000, cs: 3900, us: 9, sy: 2, id: 89, wa: 0, st: 0, gu: 0, ...over,
  };
}

/** One sample per second from fromMs on. */
export function run(fromMs: number, seconds: number, over: Partial<Sample> | ((i: number) => Partial<Sample>) = {}): Sample[] {
  return Array.from({ length: seconds }, (_, i) =>
    sample(fromMs + i * 1000, typeof over === 'function' ? over(i) : over));
}

export function tempDir(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'vmstatinfo-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}
