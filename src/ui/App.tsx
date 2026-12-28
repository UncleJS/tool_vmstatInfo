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
import { cut, wrap } from './format.js';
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

/** Everything that the keys change, except the colours. */
interface Ui {
  tab: number;
  help: boolean;
  /** Index in WINDOWS. */
  zoom: number;
  /** Null: live. */
  endMs: number | null;
  /** Raw: index in COLUMNS. */
  column: number;
  /** Events: key of the selected one. */
  event: string | null;
}

interface AppProps {
  model: Model;
  sampler: ProcSampler;
  /** Why there is no new data, if that is known. */
  problem: () => string;
}

export function App({ model, sampler, problem }: AppProps): ReactNode {
  const { exit } = useApp();
  const { columns, rows } = useWindowSize();
  const [theme, setTheme] = useState<Theme>(DARK);
  const [ui, setUi] = useState<Ui>({ tab: 0, help: false, zoom: 1, endMs: null, column: 0, event: null });
  const [procs, setProcs] = useState<Proc[]>([]);
  const { tab, help, zoom, endMs, column } = ui;

  const bodyHeight = rows - 3;
  const view = useMemo((): View => ({
    windowMs: WINDOWS[zoom] as number,
    endMs,
    slots: layout(columns, bodyHeight).slots,
    rawRows: bodyHeight,
  }), [zoom, endMs, columns, bodyHeight]);
  const [snap, setSnap] = useState<Snapshot>(() => model.poll(view));

  // Several keys can arrive before the next drawing, so each one works on what the last one left behind.
  const latest = useRef({ ui, snap, view });
  latest.current = { ui, snap, view };
  const change = (patch: Partial<Ui>): void => {
    latest.current.ui = { ...latest.current.ui, ...patch };
    setUi(latest.current.ui);
  };

  useEffect(() => setSnap(model.poll(view)), [model, view]);

  const live = endMs === null;
  useEffect(() => {
    const sample = (): void => {
      if (live) setProcs(sampler.sample());
    };
    let seconds = 0;
    // One timer for both, so that the screen is drawn once.
    const timer = setInterval(() => {
      setSnap(model.poll(latest.current.view));
      if (++seconds % 2 === 0) sample();
    }, 1000);
    sample();
    const soon = setTimeout(sample, 500); // CPU use needs two readings
    return () => {
      clearInterval(timer);
      clearTimeout(soon);
    };
  }, [model, sampler, live]);
  const withCommand = useCallback((p: Proc) => sampler.withCommand(p), [sampler]);

  // The selection follows the event, also when newer ones appear above it.
  const { events } = snap;
  const place = (list: PastEvent[], event: string | null): number =>
    Math.max(0, list.findIndex((e) => keyOf(e) === event));
  const newest = events[0] && snap.eventsProgress >= 1 ? keyOf(events[0]) : null;
  useEffect(() => {
    if (tab === 3 && newest !== null && latest.current.ui.event === null) change({ event: newest });
  }, [tab, newest]);

  const goTo = (ms: number | null): void => {
    const { snap: s } = latest.current;
    change({ endMs: ms === null || ms >= s.nowMs ? null : Math.max(s.firstMs, ms) });
  };
  const step = (n: number): void => {
    const { snap: s, ui: { endMs: at } } = latest.current;
    if (at === null && n > 0) return;
    // Going back from live starts at the newest row, which is on the screen already.
    const to = model.step(at ?? s.lastMs, n);
    if (to === null || (n > 0 && to >= s.lastMs)) goTo(n > 0 ? null : at);
    else goTo(to);
  };

  const onKey = (input: string, key: Key): void => {
    const { ui: now, snap: s } = latest.current;
    if (input === 'q') return exit(0);
    if (input === '?' || (now.help && key.escape)) return change({ help: !now.help });
    if (input >= '1' && input <= '4' && input.length === 1) return change({ tab: Number(input) - 1, help: false });
    if (key.tab) return change({ tab: (now.tab + (key.shift ? TABS.length - 1 : 1)) % TABS.length, help: false });
    if (input === 't') return setTheme((x) => (x === DARK ? LIGHT : DARK));
    if (input === 'l') return goTo(null);
    if (input === ' ') return goTo(now.endMs === null ? s.lastMs : null);
    if (now.help) return;
    if (now.tab === 0) {
      const shift = (WINDOWS[now.zoom] as number) / 6;
      const from = now.endMs ?? s.nowMs;
      if (input === '+' || input === '=') change({ zoom: Math.min(WINDOWS.length - 1, now.zoom + 1) });
      else if (input === '-') change({ zoom: Math.max(0, now.zoom - 1) });
      else if (key.leftArrow) goTo(from - shift);
      else if (key.rightArrow) goTo(from + shift);
    } else if (now.tab === 1) {
      const page = bodyHeight - 5;
      if (key.leftArrow) change({ column: Math.max(0, now.column - 1) });
      else if (key.rightArrow) change({ column: Math.min(COLUMNS.length - 1, now.column + 1) });
      else if (key.upArrow) step(-1);
      else if (key.downArrow) step(1);
      else if (key.pageUp) step(-page);
      else if (key.pageDown) step(page);
    } else if (now.tab === 3 && s.events.length > 0) {
      const at = place(s.events, now.event);
      const pick = (i: number): void =>
        change({ event: keyOf(s.events[Math.min(s.events.length - 1, Math.max(0, i))] as PastEvent) });
      if (key.upArrow) pick(at - 1);
      else if (key.downArrow) pick(at + 1);
      else if (key.pageUp) pick(at - 10);
      else if (key.pageDown) pick(at + 10);
      else if (key.return) {
        goTo((s.events[at] as PastEvent).worstMs);
        change({ tab: 0 });
      }
    }
  };
  useInput((input, key) => {
    // Quick typing can arrive in one piece, then also Tab and Enter are only characters.
    if (input.length > 1) for (const c of input) onKey(c, { ...key, tab: c === '\t', return: c === '\r' });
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
  else if (snap.state !== 'ok') {
    const why = wrap(problem(), columns - 2).map((s): Row => [{ s: ` ${s}`, fg: t.status.critical }]);
    body = <Lines rows={[[], [{ s: ` ${snap.message}` }], ...why]} width={columns} height={bodyHeight} />;
  }
  else if (tab === 0) body = <Overview {...props} />;
  else if (tab === 1) body = <RawScreen {...props} column={COLUMNS[column] ?? 'r'} />;
  else if (tab === 2) body = <ProcessScreen {...props} />;
  else body = <EventScreen {...props} selected={place(events, ui.event)} />;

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
