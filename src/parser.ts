// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { COLUMNS, type Column, type Values } from './types.js';

/**
 * Reads the output of `vmstat -w`. Columns are found by the name in the header,
 * not by position, so versions with and without `gu` both work.
 */
export class VmstatParser {
  #index: Map<Column, number> | null = null;
  #width = 0;
  /** Lines that looked like neither a header nor data. */
  skipped = 0;

  /** Returns the values of a data line, or null for headers and anything else. */
  parse(line: string): Values | null {
    const tokens = line.trim().split(/\s+/);
    if (tokens[0] === '' || tokens[0]?.startsWith('procs') || tokens[0]?.startsWith('--')) return null;
    if (tokens.includes('r') && tokens.includes('id')) {
      this.#readHeader(tokens);
      return null;
    }
    if (!this.#index || tokens.length !== this.#width || !tokens.every((x) => /^\d+$/.test(x))) {
      this.skipped++;
      return null;
    }
    const out: Partial<Record<Column, number | null>> = {};
    for (const c of COLUMNS) {
      const i = this.#index.get(c);
      out[c] = i === undefined ? null : Number(tokens[i]);
    }
    return out as Values;
  }

  #readHeader(tokens: string[]): void {
    const index = new Map<Column, number>();
    for (const c of COLUMNS) {
      const i = tokens.indexOf(c);
      if (i >= 0) index.set(c, i);
      else if (c !== 'gu') throw new Error(`vmstat output has no "${c}" column: ${tokens.join(' ')}`);
    }
    this.#index = index;
    this.#width = tokens.length;
  }
}
