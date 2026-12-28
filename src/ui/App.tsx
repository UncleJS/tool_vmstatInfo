// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { Box, useApp, useInput, useWindowSize, type Key } from 'ink';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { PastEvent } from '../events.js';
import { Model, type Snapshot, type View } from '../model.js';
import { ProcSampler, type Proc } from '../procs.js';
import { formatDateTime } from '../timefmt.js';
import { COLUMNS } from '../types.js';
import type { Row } from './chart.js';
import { cut } from './format.js';
import { Line, Lines, padTo, ThemeContext } from './parts.js';
import { EventScreen, HelpScreen, layout, Overview, ProcessScreen, RawScreen } from './screens.js';
import { DARK, LIGHT, SIGN, type Theme } from './theme.js';

const MIN = 60_000;
export const WINDOWS = [5 * MIN, 15 * MIN, 60 * MIN, 360 * MIN, 1440 * MIN];
const WINDOW_NAMES = ['5m', '15m', '1h', '6h', '24h'];
const TABS = ['Overview', 'Raw', 'Processes', 'Events'];
const MIN_COLUMNS = 80;
const MIN_ROWS = 24;

const KEYS = [
  [['+/-', 'time'], ['←→', 'move'], ['Space', 'pause'], ['l', 'live'], ['t', 'theme'], ['?', 'help'], ['q', 'quit']],
  [['←→', 'column'], ['↑↓', 'move'], ['Space', 'pause'], ['l', 'live'], ['t', 'theme'], ['?', 'help'], ['q', 'quit']],
  [['Space', 'pause'], ['l', 'live'], ['t', 'theme'], ['?', 'help'], ['q', 'quit']],
  [['↑↓', 'choose'], ['Enter', 'show graphs'], ['l', 'live'], ['t', 'theme'], ['?', 'help'], ['q', 'quit']],
];

const keyOf = (e: PastEvent): string => `${e.id}/${e.startMs}`;

interface AppProps {
  model: Model;
  sampler: ProcSampler;
}

export function App({ model, sampler }: AppProps): ReactNode {
  const { exit } = useApp();
  const { columns, rows } = useWindowSize();
  const [theme, setTheme] = useState<Theme>(DARK);
  const [tab, setTab] = useState(0);
  const [help, setHelp] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [endMs, setEndMs] = useState<number | null>(null);
  const [column, setColumn] = useState(0);
  const [event, setEvent] = useState<string | null>(null);
  const [procs, setProcs] = useState<Proc[]>([]);

  const bodyHeight = rows - 3;
  const view = useMemo((): View => ({
    windowMs: WINDOWS[zoom] as number,
    endMs,
    slots: layout(columns, bodyHeight).slots,
    rawRows: bodyHeight,
  }), [zoom, endMs, columns, bodyHeight]);
  const [snap, setSnap] = useState<Snapshot>(() => model.poll(view));

  // Keys act on what is on the screen now, also when several arrive at once.
  const latest = useRef({ snap, endMs });
  latest.current = { snap, endMs };

  useEffect(() => {
    const poll = (): void => setSnap(model.poll(view));
    poll();
    const timer = setInterval(poll, 1000);
    return () => clearInterval(timer);
  }, [model, view]);

  const live = endMs === null;
  useEffect(() => {
    if (!live) return;
    const sample = (): void => setProcs(sampler.sample());
    sample();
    const soon = setTimeout(sample, 500); // CPU use needs two readings
    const timer = setInterval(sample, 2000);
    return () => {
      clearTimeout(soon);
      clearInterval(timer);
    };
  }, [sampler, live]);
  const withCommand = useCallback((p: Proc) => sampler.withCommand(p), [sampler]);

  const goTo = (ms: number | null): void => {
    const { snap: s } = latest.current;
    const next = ms === null || ms >= s.nowMs ? null : Math.max(s.firstMs, ms);
    latest.current.endMs = next;
    setEndMs(next);
  };
  const step = (n: number): void => {
    const { snap: s, endMs: at } = latest.current;
    if (at === null && n > 0) return;
    // Going back from live starts at the newest row, which is on the screen already.
    const to = model.step(at ?? s.lastMs, n);
    if (to === null || (n > 0 && to >= s.lastMs)) goTo(n > 0 ? null : at);
    else goTo(to);
  };

  // The selection follows the event, also when newer ones appear above it.
  const events = snap.events;
  const chosen = Math.max(0, events.findIndex((e) => keyOf(e) === event));

  const onKey = (input: string, key: Key): void => {
    if (input === 'q') return exit(0);
    if (input === '?' || (help && key.escape)) return setHelp((h) => !h);
    if (input >= '1' && input <= '4' && input.length === 1) {
      setTab(Number(input) - 1);
      return setHelp(false);
    }
    if (key.tab) {
      setTab((x) => (x + (key.shift ? TABS.length - 1 : 1)) % TABS.length);
      return setHelp(false);
    }
    if (input === 't') return setTheme((x) => (x === DARK ? LIGHT : DARK));
    if (input === 'l') return goTo(null);
    if (input === ' ') return goTo(latest.current.endMs === null ? latest.current.snap.lastMs : null);
    if (help) return;
    if (tab === 0) {
      const shift = (WINDOWS[zoom] as number) / 6;
      const from = latest.current.endMs ?? latest.current.snap.nowMs;
      if (input === '+' || input === '=') setZoom((z) => Math.min(WINDOWS.length - 1, z + 1));
      else if (input === '-') setZoom((z) => Math.max(0, z - 1));
      else if (key.leftArrow) goTo(from - shift);
      else if (key.rightArrow) goTo(from + shift);
    } else if (tab === 1) {
      const page = bodyHeight - 5;
      if (key.leftArrow) setColumn((c) => Math.max(0, c - 1));
      else if (key.rightArrow) setColumn((c) => Math.min(COLUMNS.length - 1, c + 1));
      else if (key.upArrow) step(-1);
      else if (key.downArrow) step(1);
      else if (key.pageUp) step(-page);
      else if (key.pageDown) step(page);
    } else if (tab === 3 && events.length > 0) {
      const pick = (i: number): void => setEvent(keyOf(events[Math.min(events.length - 1, Math.max(0, i))] as PastEvent));
      if (key.upArrow) pick(chosen - 1);
      else if (key.downArrow) pick(chosen + 1);
      else if (key.pageUp) pick(chosen - 10);
      else if (key.pageDown) pick(chosen + 10);
      else if (key.return) {
        const e = events[chosen];
        if (e) goTo(e.worstMs - 1);
        setTab(0);
      }
    }
  };
  useInput((input, key) => {
    // Quick typing can arrive in one piece.
    if (input.length > 1) for (const c of input) onKey(c, key);
    else onKey(input, key);
  });

  if (columns < MIN_COLUMNS || rows < MIN_ROWS) {
    return <Line row={[{ s: `Needs ${MIN_COLUMNS}x${MIN_ROWS}, this is ${columns}x${rows}. q quits.` }]} />;
  }

  const t = theme;
  const mode = !live ? '‖ PAUSED' : snap.stale || snap.state !== 'ok' ? '✖ NO DATA' : '● LIVE';
  const right = `${mode}  ${WINDOW_NAMES[zoom]}  ${formatDateTime(snap.endMs)} `;
  const head: Row = [{ s: columns >= 100 ? ' vmstatInfo ' : ' ', bold: true, bg: t.bar }];
  TABS.forEach((name, i) => {
    const on = i === tab && !help;
    head.push({ s: ` ${i + 1} ${name} `, bold: on, fg: on ? t.ink : t.muted, bg: on ? t.selection : t.bar });
  });
  const used = head.reduce((n, p) => n + p.s.length, 0);
  head.push({ s: right.padStart(columns - used), bg: t.bar });

  const { severity, text } = snap.headline;
  const foot: Row = [{ s: ' ' }];
  for (const [k, what] of KEYS[help ? 2 : tab] as string[][]) {
    foot.push({ s: k as string, bold: true }, { s: ` ${what}   `, fg: t.muted });
  }
  const props = { snap, procs, withCommand, width: columns, height: bodyHeight };
  let body: ReactNode;
  if (help) body = <HelpScreen width={columns} height={bodyHeight} />;
  else if (snap.state !== 'ok') body = <Lines rows={[[], [{ s: ` ${snap.message}` }]]} width={columns} height={bodyHeight} />;
  else if (tab === 0) body = <Overview {...props} />;
  else if (tab === 1) body = <RawScreen {...props} column={COLUMNS[column] ?? 'r'} />;
  else if (tab === 2) body = <ProcessScreen {...props} />;
  else body = <EventScreen {...props} selected={chosen} />;

  return (
    <ThemeContext.Provider value={theme}>
      <Box flexDirection="column" width={columns} height={rows} backgroundColor={t.surface}>
        <Line row={head} />
        <Line row={padTo([{ s: ` ${SIGN[severity]} ${cut(text, columns - 4)}`, bold: true, fg: t.status[severity] }], columns)} />
        {body}
        <Line row={foot} />
      </Box>
    </ThemeContext.Provider>
  );
}
