// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { Box } from 'ink';
import type { ReactNode } from 'react';
import type { Snapshot } from '../model.js';
import type { Proc } from '../procs.js';
import { COLUMN_HELP, MIN_SAMPLES } from '../rules.js';
import { formatDateTime, formatDuration } from '../timefmt.js';
import { availableKiB, busyOf, type Column, type Finding, type Host, type Sample, type Severity } from '../types.js';
import type { Row } from './chart.js';
import { cut, kib, wrap } from './format.js';
import { AXIS, cpuGraph, ioGraph, memoryGraph, queueGraph, timeAxis } from './graphs.js';
import { Lines, useTheme } from './parts.js';
import { NOT_LIVE, processTable, suspects } from './processes.js';
import { rawTable } from './table.js';
import { SIGN, type Theme } from './theme.js';

export interface ScreenProps {
  snap: Snapshot;
  procs: Proc[];
  withCommand: (p: Proc) => Proc;
  width: number;
  height: number;
}

export interface Layout {
  graphWidth: number;
  graphHeight: number;
  slots: number;
  raw: number;
  list: number;
  processes: number;
}

/** How the overview divides the lines between the first two rows and the key help. */
export function layout(width: number, height: number): Layout {
  // At most one of the two grows per extra line, so a bigger window never shrinks the graphs.
  const extra = Math.max(0, height - 21);
  const raw = Math.min(11, 4 + Math.floor(extra / 4));
  const wanted = Math.min(14, 5 + Math.floor((extra + 1) / 2));
  const graphHeight = Math.max(4, Math.floor((height - 1 - raw - wanted) / 2));
  const graphWidth = Math.floor((width - 2) / 2);
  return {
    graphWidth,
    graphHeight,
    slots: Math.max(10, graphWidth - AXIS),
    raw,
    list: Math.max(1, height - 1 - raw - 2 * graphHeight),
    processes: width >= 110 ? Math.floor(width * 0.42) : 0,
  };
}

/** All titles come first; explanations fill the lines that are left. */
export function findingRows(findings: Finding[], procs: Proc[], t: Theme, width: number, height: number): Row[] {
  if (findings.length === 0) return [];
  const fits = (f: Finding): boolean => f.title.length + f.evidence.length + 4 <= width;
  const details = findings.map((f): Row[] => {
    const muted = (s: string): Row[] => wrap(s, width - 2).map((l) => [{ s: `  ${l}`, fg: t.muted }]);
    const who = suspects(f, procs);
    return [
      ...(fits(f) ? [] : wrap(f.evidence, width - 2).map((l): Row => [{ s: `  ${l}` }])),
      ...(who ? wrap(who, width - 2).map((l): Row => [{ s: `  ${l}` }]) : []),
      ...muted(f.meaning),
      ...(f.severity === 'ok' ? [] : muted(`Next: ${f.check}`)),
    ];
  });
  let room = height - findings.length;
  const rows: Row[] = [];
  findings.forEach((f, i) => {
    rows.push([
      { s: `${SIGN[f.severity]} ${f.title}`, bold: true, fg: t.status[f.severity] },
      ...(fits(f) ? [{ s: `  ${f.evidence}` }] : []),
    ]);
    const all = details[i] as Row[];
    const d = all.slice(0, Math.max(0, room));
    const last = d.at(-1)?.[0];
    if (last && d.length < all.length) d[d.length - 1] = [{ ...last, s: cut(`${last.s} …`, width) }];
    room -= d.length;
    rows.push(...d);
  });
  return rows.slice(0, height);
}

/** What the machine did in the last minute, also when nothing is wrong. */
export function summaryRows(recent: Sample[], host: Host, t: Theme): Row[] {
  if (recent.length === 0) return [];
  const mean = (of: (s: Sample) => number): number => recent.reduce((n, s) => n + of(s), 0) / recent.length;
  const busy = mean(busyOf);
  const swap = mean((s) => s.si + s.so);
  const line = (name: string, text: string): Row => [{ s: `  ${name.padEnd(8)}`, fg: t.muted }, { s: text }];
  return [
    line('CPU', `${Math.round(busy)}% busy, about ${((busy / 100) * host.cores).toFixed(1)} of ${host.cores} cores`),
    line('Memory', `${kib(mean(availableKiB))} of ${kib(host.memTotalKiB)} still available (estimate)`),
    line('Disk', `${kib(mean((s) => s.bi))}/s read, ${kib(mean((s) => s.bo))}/s written, ${swap > 0 ? `${kib(swap)}/s swapped` : 'no swapping'}`),
  ];
}

export function Overview({ snap, procs, withCommand, width, height }: ScreenProps): ReactNode {
  const t = useTheme();
  const l = layout(width, height);
  const { series, current, host } = snap;
  const w = l.graphWidth;
  const h = l.graphHeight;
  const gap = width - 2 * w;
  const listWidth = l.processes ? width - l.processes - 2 : width;
  const findings = findingRows(snap.findings, snap.live ? procs : [], t, listWidth, l.list - 1);
  if (findings.length === 0) {
    const text = !current ? 'No data to analyse here.'
      : snap.recent.length < MIN_SAMPLES ? 'Too few samples in this minute to judge.'
      : 'Nothing unusual in the last minute.';
    findings.push([{ s: text, fg: t.muted }]);
  }
  findings.push(...summaryRows(snap.recent, host, t));
  const axis = timeAxis(series, snap.endMs, t, w);
  return (
    <Box flexDirection="column" width={width} height={height}>
      <Box columnGap={gap}>
        <Lines rows={cpuGraph(series, current, t, w, h)} width={w} height={h} />
        <Lines rows={queueGraph(series, current, host, t, w, h)} width={w} height={h} />
      </Box>
      <Box columnGap={gap}>
        <Lines rows={memoryGraph(series, current, host, t, w, h)} width={w} height={h} />
        <Lines rows={ioGraph(series, current, t, w, h)} width={w} height={h} />
      </Box>
      <Box columnGap={gap}>
        <Lines rows={[axis]} width={w} height={1} />
        <Lines rows={[axis]} width={w} height={1} />
      </Box>
      <Box columnGap={2}>
        <Lines
          rows={[[{ s: 'Analysis of the last 60 s'.padEnd(listWidth), fg: t.muted, bg: t.bar }], ...findings]}
          width={listWidth}
          height={l.list}
        />
        {l.processes > 0 && (
          <Lines
            rows={snap.live
              ? processTable(procs, 'cpu', withCommand, t, l.processes, l.list)
              : wrap(NOT_LIVE, l.processes).map((s): Row => [{ s, fg: t.muted }])}
            width={l.processes}
            height={l.list}
          />
        )}
      </Box>
      <Lines
        rows={rawTable({ samples: snap.raw.filter((s) => s.t <= snap.endMs).slice(1 - l.raw), host, baseline: snap.baseline, theme: t, width })}
        width={width}
        height={l.raw}
      />
    </Box>
  );
}

export function RawScreen({ snap, width, height, column }: ScreenProps & { column: Column }): ReactNode {
  const t = useTheme();
  const { name, help } = COLUMN_HELP[column];
  const about = wrap(help, width).slice(0, 2);
  const room = height - 4;
  const at = snap.raw.findLastIndex((s) => s.t <= snap.endMs);
  const first = Math.max(0, at + 1 - room);
  return (
    <Box flexDirection="column" width={width} height={height}>
      <Lines
        rows={rawTable({
          samples: snap.raw.slice(first, first + room), host: snap.host, baseline: snap.baseline, theme: t, width,
          selected: column, markMs: snap.live ? undefined : snap.raw[at]?.t,
        })}
        width={width}
        height={height - 3}
      />
      <Lines
        rows={[
          [{ s: `${column}  ${name}`.padEnd(width), bold: true, bg: t.bar }],
          ...about.map((s): Row => [{ s, fg: t.muted }]),
        ]}
        width={width}
        height={3}
      />
    </Box>
  );
}

export function ProcessScreen({ snap, procs, withCommand, width, height }: ScreenProps): ReactNode {
  const t = useTheme();
  if (!snap.live) return <Lines rows={[[{ s: NOT_LIVE, fg: t.muted }]]} width={width} height={height} />;
  const wide = width >= 110;
  const w = wide ? Math.floor((width - 2) / 2) : width;
  const h = wide ? height : Math.floor(height / 2);
  return (
    <Box flexDirection={wide ? 'row' : 'column'} columnGap={2} width={width} height={height}>
      <Lines rows={processTable(procs, 'cpu', withCommand, t, w, h)} width={w} height={h} />
      <Lines rows={processTable(procs, 'rssKiB', withCommand, t, w, h)} width={w} height={h} />
    </Box>
  );
}

export function EventScreen({ snap, width, height, selected }: ScreenProps & { selected: number }): ReactNode {
  const t = useTheme();
  const done = snap.eventsProgress >= 1;
  const rows: Row[] = [
    [{ s: 'Warnings in the last 24 hours', bold: true },
      { s: done ? `  ${snap.events.length || 'none'}` : `  checking, ${Math.floor(snap.eventsProgress * 100)}%`, fg: t.muted }],
    [{ s: `  ${'start'.padEnd(19)}  ${'lasted'.padEnd(11)}  what`.padEnd(width), fg: t.muted, bg: t.bar }],
  ];
  const room = Math.max(1, height - rows.length);
  const first = Math.max(0, Math.min(selected - Math.floor(room / 2), snap.events.length - room));
  snap.events.slice(first, first + room).forEach((e, i) => {
    const on = first + i === selected;
    const bg = on ? t.selection : undefined;
    const head = `${on ? '›' : ' '} ${formatDateTime(e.startMs)}  ${formatDuration(e.endMs - e.startMs).padEnd(11)}  `;
    const title = `${SIGN[e.severity]} ${e.title}`;
    rows.push([
      { s: head, bg },
      { s: title, bold: true, fg: t.status[e.severity], bg },
      { s: `  ${cut(e.evidence, width - head.length - title.length - 2)}`.padEnd(width - head.length - title.length), bg },
    ]);
  });
  if (done && snap.events.length === 0) rows.push([{ s: '  Nothing needed attention.', fg: t.muted }]);
  return <Lines rows={rows} width={width} height={height} />;
}

const HELP: [string, string][] = [
  ['1 2 3 4, Tab', 'Overview, Raw, Processes, Events'],
  ['+  -', 'show a longer or shorter time in the graphs'],
  ['← →', 'move through time (Raw: choose a column)'],
  ['↑ ↓ PgUp PgDn', 'Raw: move through the samples, Events: choose one'],
  ['Enter', 'Events: show the graphs of its worst minute'],
  ['Space', 'pause, and continue live'],
  ['l', 'back to live'],
  ['t', 'dark or light'],
  ['q', 'quit'],
];

export function HelpScreen({ width, height }: { width: number; height: number }): ReactNode {
  const t = useTheme();
  const sign = (s: Severity, text: string): Row => [{ s: `${SIGN[s]} `, bold: true, fg: t.status[s] }, { s: text }];
  const rows: Row[] = [
    [{ s: 'Keys', bold: true }],
    ...HELP.map(([k, what]): Row => [{ s: `  ${k.padEnd(16)}`, fg: t.status.info }, { s: what }]),
    [],
    sign('critical', 'needs attention now'),
    sign('warning', 'worth a look'),
    sign('info', 'good to know'),
    sign('ok', 'looks odd, but is normal'),
    [{ s: 'A dot at the bottom of a graph: nothing was recorded.', fg: t.muted }],
    [{ s: 'Every column of a graph is an average; short peaks are higher.', fg: t.muted }],
    [{ s: '© 2026 UncleJS — Licensed under AGPL-3.0-or-later', fg: t.muted }],
  ];
  return <Lines rows={rows} width={width} height={height} />;
}
