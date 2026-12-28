// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

/** vmstat's own columns in vmstat's own order (`vmstat -w`, memory in KiB, I/O in KiB/s). */
export const COLUMNS = [
  'r', 'b', 'swpd', 'free', 'buff', 'cache', 'si', 'so', 'bi', 'bo', 'in', 'cs',
  'us', 'sy', 'id', 'wa', 'st', 'gu',
] as const;
export type Column = (typeof COLUMNS)[number];

/** One vmstat line. `gu` (guest time) does not exist before procps 4. */
export type Values = Record<Exclude<Column, 'gu'>, number> & { gu: number | null };

/** One vmstat line with the moment it was read, in epoch milliseconds (UTC). */
export interface Sample extends Values {
  t: number;
}

/** Average and peak of the samples in one time slot. */
export interface Bucket {
  t: number;
  n: number;
  avg: Values;
  max: Values;
  /** Peaks of sums, which cannot be derived from the peaks of the single columns. */
  peak: { busy: number; disk: number; swap: number; tasks: number };
}

/** Time slots in order; null where nothing was recorded. */
export interface Series {
  fromMs: number;
  bucketMs: number;
  buckets: (Bucket | null)[];
}

export interface Host {
  cores: number;
  memTotalKiB: number;
  swapTotalKiB: number;
}

/** What is normal on this machine: medians over a long period. */
export interface Baseline {
  samples: number;
  in: number;
  cs: number;
}

/** `ok` marks something that looks odd but is not a problem. */
export type Severity = 'ok' | 'info' | 'warning' | 'critical';

export type FindingId =
  | 'cpu-overloaded' | 'cpu-busy' | 'kernel-heavy' | 'disk-wait' | 'swapping' | 'memory-low'
  | 'memory-climbing' | 'switching' | 'interrupts' | 'steal'
  | 'free-low-ok' | 'swap-idle-ok';

export interface Finding {
  id: FindingId;
  severity: Severity;
  /** Short, plain statement, e.g. "CPU overloaded". */
  title: string;
  /** The numbers behind it. */
  evidence: string;
  /** What it means for the user. */
  meaning: string;
  /** What to look at next. */
  check: string;
  columns: Column[];
}

/** Share of the CPU doing work. Guest time counts as work; stolen time and waiting do not. */
export function busyOf(v: Pick<Values, 'id' | 'wa' | 'st'>): number {
  return Math.max(0, 100 - v.id - v.wa - v.st);
}

/** Memory that programs can still get: free plus what the kernel can give back. An estimate. */
export function availableKiB(v: Pick<Values, 'free' | 'buff' | 'cache'>): number {
  return v.free + v.buff + v.cache;
}
