// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

// Drives the real program in a real terminal (tmux) with real key presses.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { describe, test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { Store } from '../src/store.js';
import { formatDateTime } from '../src/timefmt.js';
import { GIB, HOST, run, tempDir } from './helpers.js';

const CLI = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** 40 minutes of history up to now with a CPU overload 20 minutes ago, and a writer that goes on. */
function history(db: string): { store: Store; startMs: number; tick: () => void } {
  const store = Store.openWriter(db);
  store.setHost(HOST, Date.now());
  const now = Date.now();
  const startMs = now - 2400_000;
  run(startMs, 2401, (i) => {
    const wave = Math.round(10 + 8 * Math.sin(i / 60));
    if (i > 1200 && i < 1500) return { r: 30, us: 90, sy: 8, id: 2, cache: 15 * GIB };
    if (i > 600 && i < 660) return { si: 200, so: 900, swpd: 50_000, bi: 40_000 };
    return { us: wave, id: 98 - wave, bo: i % 30 === 0 ? 80_000 : 200, swpd: i > 600 ? 50_000 : 0 };
  }).filter((_, i) => i < 1800 || i > 1950).forEach((s) => store.insert(s));
  return { store, startMs, tick: () => store.insert({ ...run(Date.now(), 1)[0]!, swpd: 50_000 }) };
}

class Terminal {
  #socket: string;
  constructor(t: TestContext, dir: string, width: number, height: number, command: string) {
    this.#socket = join(dir, 'tmux');
    this.#tmux('-f', '/dev/null', 'new-session', '-d', '-x', String(width), '-y', String(height),
      `env TERM=tmux-256color COLORTERM=truecolor TZ=Africa/Johannesburg LANG=en_US.UTF-8 sh -c 'echo BEFORE; ${command}; echo EXIT=$?; exec sleep 1000'`);
    t.after(() => { try { this.#tmux('kill-server'); } catch { /* gone */ } });
  }
  #tmux(...args: string[]): string {
    return execFileSync('tmux', ['-u', '-S', this.#socket, ...args], { encoding: 'utf8' });
  }
  screen(colours = false): string {
    return this.#tmux('capture-pane', '-p', ...(colours ? ['-e'] : []));
  }
  keys(...keys: string[]): void {
    this.#tmux('send-keys', ...keys);
  }
  resize(width: number, height: number): void {
    this.#tmux('resize-window', '-x', String(width), '-y', String(height));
  }
  async until(what: RegExp, ms = 8000): Promise<string> {
    const end = Date.now() + ms;
    for (;;) {
      const s = this.screen();
      if (what.test(s)) return s;
      if (Date.now() > end) assert.fail(`never saw ${what} in:\n${s}`);
      await sleep(100);
    }
  }
}

const NO_LOCALE_DATE = /\d{1,2}\/\d{1,2}\/\d{4}|\b[AP]M\b/;

// Each test has its own terminal, so they can run side by side.
describe('terminal', { concurrency: true }, () => {
for (const [width, height] of [[80, 24], [120, 40], [200, 60]] as const) {
  test(`every tab fits in ${width}x${height}`, async (t) => {
    const dir = tempDir(t);
    const db = join(dir, 'a.db');
    const h = history(db);
    const timer = setInterval(h.tick, 1000);
    t.after(() => { clearInterval(timer); h.store.close(); });
    const term = new Terminal(t, dir, width, height, `VMSTATINFO_DB=${db} node ${CLI} tui`);
    const show = (name: string, s: string): void => {
      assert.doesNotMatch(s, NO_LOCALE_DATE);
      assert.doesNotMatch(s, /NaN|undefined|Infinity|\[object/);
      if (process.env['SHOW']) console.log(`--- ${name} ${width}x${height}\n${s}`);
    };

    let s = await term.until(/● LIVE/);
    await sleep(700);
    s = term.screen();
    show('overview', s);
    for (const word of ['CPU', 'Tasks', 'Memory', 'Disk/s', 'Analysis', 'swap', 'pause']) assert.ok(s.includes(word), `${word} in\n${s}`);
    assert.equal(s.split('\n').filter((l) => l.trim()).length, height - blank(s), 'the last line is the key help');

    term.keys('+');
    show('1h', await term.until(/1h {2}\d{4}-/));
    term.keys('4');
    s = await term.until(/CPU overloaded/);
    show('events', s);
    // Newest first, so the overload is above the swapping.
    assert.ok(s.indexOf('CPU overloaded') < s.indexOf('wapping'));
    term.keys('Enter');
    s = await term.until(/PAUSED/);
    await sleep(300);
    s = term.screen();
    show('event in the graphs', s);
    assert.match(s, /CPU overloaded/);

    term.keys('2');
    s = await term.until(/swpd/);
    show('raw', s);
    for (let i = 0; i < 20; i++) term.keys('Right');
    s = await term.until(/^gu /m);
    show('raw, last column', s);
    assert.match(s, / gu *$/m);
    const lastRow = (x: string): string | undefined => x.split('\n').filter((l) => /^(\d{4}-\d\d-\d\d )?\d\d:\d\d:\d\d /.test(l)).at(-1);
    const before = lastRow(s);
    term.keys('PageUp');
    await sleep(400);
    assert.notEqual(lastRow(term.screen()), before);

    term.keys('3');
    show('processes, paused', await term.until(/not recorded/));
    term.keys('l');
    s = await term.until(/Top by memory/);
    await sleep(800);
    show('processes', term.screen());

    term.keys('?');
    show('help', await term.until(/back to live/));
    term.keys('?');
    term.keys('t');
    term.keys('1');
    await sleep(500);
    assert.ok(term.screen(true).includes('48;2;255;255;255'), 'the light theme is on');
    show('light', term.screen());

    term.keys('q');
    s = await term.until(/EXIT=0/);
    assert.match(s, /BEFORE/, 'the terminal is as it was before');
  });
}

});

function blank(s: string): number {
  return s.replace(/\n$/, '').split('\n').filter((l) => !l.trim()).length;
}

describe('states', { concurrency: true }, () => {
test('a stopped recorder, a small window, and Ctrl+C', async (t) => {
  const dir = tempDir(t);
  const db = join(dir, 'a.db');
  const h = history(db);
  const term = new Terminal(t, dir, 80, 24, `VMSTATINFO_DB=${db} node ${CLI} tui`);
  await term.until(/● LIVE/);
  const s = await term.until(/No new data for/, 15_000);
  assert.match(s, /NO DATA/);
  h.tick();
  await term.until(/● LIVE/);
  term.resize(60, 20);
  await term.until(/Needs 80x24/);
  term.resize(120, 40);
  await term.until(/Tasks/);
  // Back to the very beginning: it stops at the first sample.
  for (let i = 0; i < 40; i++) term.keys('Left');
  await term.until(new RegExp(`PAUSED.*${formatIn(h.startMs)}`));
  term.keys('C-c');
  await term.until(/EXIT=0/);
  h.store.close();
});

function formatIn(ms: number): string {
  // Johannesburg is UTC+2 all year; the test itself runs in UTC.
  return formatDateTime(ms + 2 * 3600_000);
}

test('without a database it waits, and without a terminal it says why', async (t) => {
  const dir = tempDir(t);
  const db = join(dir, 'a.db');
  const term = new Terminal(t, dir, 80, 24, `VMSTATINFO_DB=${db} node ${CLI} tui`);
  await term.until(/Waiting for the recorder/);
  const h = history(db);
  await term.until(/● LIVE/);
  h.store.close();
  assert.throws(() => execFileSync('node', [CLI, 'tui'], { stdio: ['ignore', 'pipe', 'pipe'] }),
    (e: { status: number; stderr: Buffer }) => e.status === 2 && /needs a terminal/.test(e.stderr.toString()));
});
});
