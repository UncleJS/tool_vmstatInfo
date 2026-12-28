// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import type { Severity } from '../types.js';

export interface Theme {
  name: 'dark' | 'light';
  surface: string;
  bar: string;
  ink: string;
  muted: string;
  grid: string;
  /** Series colours in a fixed order that stays distinguishable with colour blindness. */
  series: { blue: string; orange: string; aqua: string; yellow: string; magenta: string };
  status: Record<Severity, string>;
  /** Text on a status or selection colour. */
  onStatus: string;
  selection: string;
}

export const DARK: Theme = {
  name: 'dark',
  surface: '#191919',
  bar: '#303030',
  ink: '#efefef',
  muted: '#9c9c9c',
  grid: '#6b6b6b',
  series: { blue: '#338ced', orange: '#e76624', aqua: '#00a888', yellow: '#d28e05', magenta: '#e24d8b' },
  status: { ok: '#0aac23', info: '#6aabf1', warning: '#fbb315', critical: '#f07475' },
  onStatus: '#0b0b0b',
  selection: '#0e3d7e',
};

export const LIGHT: Theme = {
  name: 'light',
  surface: '#ffffff',
  bar: '#e7e7e7',
  ink: '#191919',
  muted: '#666666',
  grid: '#8f8f8f',
  series: { blue: '#257de0', orange: '#d4541a', aqua: '#008f73', yellow: '#a87400', magenta: '#cf4a84' },
  // Darker than the reference status colours: here they are text, not marks.
  status: { ok: '#006c10', info: '#1b64be', warning: '#8a5a00', critical: '#b3261e' },
  onStatus: '#ffffff',
  selection: '#cce3fd',
};

/** Severity is always shown with a sign and a word, never by colour alone. */
export const SIGN: Record<Severity, string> = { ok: '✓', info: 'i', warning: '▲', critical: '✖' };
