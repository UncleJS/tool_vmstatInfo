// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

const trim = (n: number): string => (n < 9.95 ? n.toFixed(1).replace(/\.0$/, '') : String(Math.round(n)));

/** 512K, 1.5M, 21G, 2T (binary units, like vmstat's KiB). */
export function kib(v: number): string {
  if (v < 1023.5) return `${Math.round(v)}K`;
  if (v / 1024 < 1023.5) return `${trim(v / 1024)}M`;
  if (v / 1024 ** 2 < 1023.5) return `${trim(v / 1024 ** 2)}G`;
  return `${trim(v / 1024 ** 3)}T`;
}

/** 950, 12k, 1.5M */
export function count(v: number): string {
  if (v < 999.5) return String(Math.round(v));
  if (v < 999_500) return `${trim(v / 1000)}k`;
  return `${trim(v / 1e6)}M`;
}

/** 1, 2 or 5 times a power of ten, at or above v. */
export function niceMax(v: number): number {
  if (!(v > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 5]) if (v <= m * p) return m * p;
  return 10 * p;
}

/** The same in binary units, so that the axis reads 500K, 1M, 2M. */
export function niceKib(v: number): number {
  let unit = 1;
  while (v / unit > 1000) unit *= 1024;
  return Math.max(unit === 1 ? 10 : unit, niceMax(v / unit) * unit);
}

export function cut(s: string, width: number): string {
  const chars = [...s];
  if (chars.length <= width) return s;
  return width <= 0 ? '' : `${chars.slice(0, width - 1).join('')}…`;
}

/** Breaks a text into lines at spaces; a longer word is cut. */
export function wrap(s: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of s.split(' ')) {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line);
      line = '';
    }
    line = line ? `${line} ${word}` : cut(word, width);
  }
  if (line) lines.push(line);
  return lines;
}
