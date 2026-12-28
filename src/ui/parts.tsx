// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { Box, Text } from 'ink';
import { createContext, useContext, type ReactNode } from 'react';
import type { Row } from './chart.js';
import { DARK, type Theme } from './theme.js';

export const ThemeContext = createContext<Theme>(DARK);
export const useTheme = (): Theme => useContext(ThemeContext);

/** One line of the screen; never wraps. */
export function Line({ row }: { row: Row }): ReactNode {
  const theme = useTheme();
  if (row.length === 0) return <Text> </Text>;
  return (
    <Text wrap="truncate-end">
      {row.map((p, i) => (
        <Text key={i} color={p.fg ?? theme.ink} {...(p.bg ? { backgroundColor: p.bg } : {})} bold={p.bold ?? false}>
          {p.s}
        </Text>
      ))}
    </Text>
  );
}

/** Fixed number of lines: what does not fit is left out, what is missing stays empty. */
export function Lines({ rows, width, height }: { rows: Row[]; width: number; height: number }): ReactNode {
  return (
    <Box flexDirection="column" width={width} height={height} flexShrink={0} overflow="hidden">
      {rows.slice(0, height).map((r, i) => <Line key={i} row={r} />)}
    </Box>
  );
}

export function padTo(row: Row, width: number): Row {
  const used = row.reduce((n, p) => n + [...p.s].length, 0);
  return used < width ? [...row, { s: ' '.repeat(width - used) }] : row;
}
