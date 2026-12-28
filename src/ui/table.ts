// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

// The raw vmstat rows as a table.
import { cellSeverity } from '../rules.js';
import { formatDateTime, formatTime } from '../timefmt.js';
import { COLUMNS, type Baseline, type Column, type Host, type Sample } from '../types.js';
import type { Row } from './chart.js';
import type { Theme } from './theme.js';

/** Left out first when the screen is narrow; the Raw tab always has all of them. */
const LESS_IMPORTANT: Column[] = ['gu', 'st', 'buff', 'swpd', 'in', 'cs', 'b'];

export interface TableOptions {
  samples: Sample[];
  host: Host;
  baseline: Baseline | null;
  theme: Theme;
  width: number;
  /** Raw tab: the marked column; the table scrolls sideways to keep it visible. */
  selected?: Column | undefined;
  /** The row of the moment that is looked at. */
  markMs?: number | undefined;
}

const text = (s: Sample, c: Column): string => (s[c] === null ? '-' : String(s[c]));

export function rawTable(o: TableOptions): Row[] {
  const t = o.theme;
  const size = (c: Column): number => o.samples.reduce((n, s) => Math.max(n, text(s, c).length), c.length) + 1;
  let columns: Column[] = [...COLUMNS];
  const widthOf = (): number => columns.reduce((n, c) => n + size(c), 0);
  // The date is in the first row of the screen, so the time is enough when there is little room.
  const long = widthOf() + 19 <= o.width;
  const timeWidth = long ? 19 : 8;
  if (o.selected === undefined) {
    for (const c of LESS_IMPORTANT) {
      if (widthOf() + timeWidth <= o.width) break;
      columns = columns.filter((x) => x !== c);
    }
  } else {
    const at = columns.indexOf(o.selected);
    let first = 0;
    const span = (): number => columns.slice(first, at + 1).reduce((n, c) => n + size(c), 0);
    while (first < at && span() + timeWidth > o.width) first++;
    columns = columns.slice(first);
    while (columns.length > 1 && widthOf() + timeWidth > o.width) columns.pop();
  }
  const header: Row = [{ s: 'time'.padEnd(timeWidth), fg: t.muted, bg: t.bar }];
  for (const c of columns) {
    header.push({
      s: c.padStart(size(c)),
      bold: c === o.selected,
      fg: c === o.selected ? t.ink : t.muted,
      bg: c === o.selected ? t.selection : t.bar,
    });
  }
  const rows = o.samples.map((s): Row => {
    const mark = s.t === o.markMs ? { fg: t.ink, bg: t.selection } : { fg: t.muted };
    const row: Row = [{ s: long ? formatDateTime(s.t) : formatTime(s.t), ...mark }];
    for (const c of columns) {
      const v = text(s, c);
      const severity = cellSeverity(c, s, o.host, o.baseline);
      const bg = c === o.selected ? t.selection : undefined;
      row.push({ s: ' '.repeat(size(c) - v.length), bg });
      if (severity === 'critical') row.push({ s: v, bold: true, fg: t.onStatus, bg: t.status.critical });
      else if (severity) row.push({ s: v, bold: true, fg: t.status.warning, bg });
      else row.push({ s: v, fg: v === '0' ? t.muted : t.ink, bg });
    }
    return row;
  });
  return [header, ...rows];
}
