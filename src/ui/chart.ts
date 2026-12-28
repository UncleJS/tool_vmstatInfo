// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

// Graphs as text: every function returns rows of coloured pieces.

export interface Piece {
  s: string;
  fg?: string | undefined;
  bg?: string | undefined;
  bold?: boolean;
}
export type Row = Piece[];

const EIGHTHS = [' ', '▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'];

function same(a: Piece, b: Piece): boolean {
  return a.fg === b.fg && a.bg === b.bg && a.bold === b.bold;
}

/** Joins neighbours with the same style: fewer pieces to draw. */
export function compact(row: Row): Row {
  const out: Row = [];
  for (const p of row) {
    const last = out.at(-1);
    if (last && same(last, p)) last.s += p.s;
    else out.push({ ...p });
  }
  return out;
}

export interface StackOptions {
  /** One entry per column, bottom series first; null where nothing was recorded. */
  columns: (number[] | null)[];
  colors: string[];
  max: number;
  height: number;
  /** Line across the empty part of the graph, e.g. the number of cores. */
  reference?: number | undefined;
  grid: string;
  referenceColor: string;
}

/** Stacked columns with a resolution of an eighth of a line. */
export function stack(o: StackOptions): Row[] {
  const full = o.height * 8;
  const tops = o.columns.map((values) => {
    if (!values) return null;
    let sum = 0;
    let any = false;
    const t = values.map((v) => {
      sum += Math.max(0, v);
      any ||= v > 0;
      return Math.min(full, Math.round((sum / o.max) * full));
    });
    // Something small is not nothing: show at least the thinnest line.
    if (any && (t.at(-1) ?? 0) === 0) {
      const first = values.findIndex((v) => v > 0);
      for (let i = first; i < t.length; i++) t[i] = 1;
    }
    return t;
  });
  const refLine = o.reference === undefined || o.reference > o.max
    ? -1
    : Math.min(o.height - 1, Math.floor((o.reference / o.max) * o.height));

  const rows: Row[] = [];
  for (let line = o.height - 1; line >= 0; line--) {
    const row: Row = [];
    for (const t of tops) {
      if (!t) {
        row.push(line === 0 ? { s: '·', fg: o.grid } : { s: ' ' });
        continue;
      }
      const low = line * 8;
      const parts: { color: string | undefined; size: number }[] = [];
      let from = low;
      t.forEach((end, i) => {
        const size = Math.min(end, low + 8) - from;
        if (size > 0) {
          parts.push({ color: o.colors[i], size });
          from += size;
        }
      });
      if (from < low + 8) parts.push({ color: undefined, size: low + 8 - from });
      row.push(cell(parts, line === refLine ? o.referenceColor : undefined));
    }
    rows.push(compact(row));
  }
  return rows;
}

/**
 * One character can show two colours, and the empty part counts as one: it keeps its size, so that
 * the total is always right. The smallest series goes to its bigger neighbour.
 */
function cell(parts: { color: string | undefined; size: number }[], reference: string | undefined): Piece {
  while (parts.length > 2) {
    const series = parts.filter((p) => p.color !== undefined);
    const smallest = series.reduce((a, b) => (b.size < a.size ? b : a));
    const i = series.indexOf(smallest);
    const [below, above] = [series[i - 1], series[i + 1]];
    const heir = !below || (above && above.size > below.size) ? above : below;
    if (heir) heir.size += smallest.size;
    parts.splice(parts.indexOf(smallest), 1);
  }
  const [lower, upper] = parts;
  if (!lower) return { s: ' ' };
  if (!upper) {
    if (lower.color) return { s: '█', fg: lower.color };
    return reference ? { s: '╌', fg: reference } : { s: ' ' };
  }
  const split = Math.min(7, Math.max(1, Math.round((lower.size / (lower.size + upper.size)) * 8)));
  return { s: EIGHTHS[split] as string, fg: lower.color, bg: upper.color };
}

/** A graph in one line of text. */
export function spark(values: (number | null)[], max: number, color: string, grid: string): Row {
  return compact(values.map((v): Piece => {
    if (v === null) return { s: ' ' };
    if (v <= 0) return { s: '▁', fg: grid };
    return { s: EIGHTHS[Math.min(8, Math.max(1, Math.round((v / max) * 8)))] as string, fg: color };
  }));
}

/** Labels left of a graph: text at the line that belongs to its value. On the same line the later one wins. */
export function axis(marks: { value: number; label: string }[], max: number, height: number, width: number): string[] {
  const out = new Array<string>(height).fill(' '.repeat(width));
  for (const m of marks) {
    if (m.value > max) continue;
    const line = Math.min(height - 1, Math.floor((m.value / max) * height));
    out[height - 1 - line] = m.label.padStart(width);
  }
  return out;
}
