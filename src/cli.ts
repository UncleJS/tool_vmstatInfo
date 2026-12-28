// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { parseArgs } from 'node:util';
import { isSea } from 'node:sea';
import { Companion, endWithParent, lockRecording } from './companion.js';
import { printSamples } from './kernel.js';
import { record } from './recorder.js';
import { formatUtc } from './timefmt.js';

const USAGE = `Usage: vmstatinfo [command]
  (none)   open the screen, and record while it is open
  record   only record, until it is stopped
  tui      only open the screen
  sample   print a line every second, with the numbers of vmstat
Environment:
  VMSTATINFO_DB          database file (default ~/.local/state/vmstatinfo/vmstat.db)
  VMSTATINFO_KEEP_DAYS   days to keep, 1 to 365 (default 7)`;

function databasePath(): string {
  const chosen = process.env['VMSTATINFO_DB'];
  if (chosen) return chosen;
  const state = process.env['XDG_STATE_HOME'];
  const path = join(state && isAbsolute(state) ? state : join(homedir(), '.local', 'state'), 'vmstatinfo', 'vmstat.db');
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  return path;
}

async function main(): Promise<number> {
  let command = 'help';
  let withParent = false;
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: { help: { type: 'boolean', short: 'h' }, 'with-parent': { type: 'boolean' } },
    });
    if (values.help) {
      console.log(USAGE);
      return 0;
    }
    withParent = values['with-parent'] ?? false;
    if (positionals.length <= 1) command = positionals[0] ?? 'both';
  } catch (e) {
    console.error((e as Error).message);
  }
  if (!['both', 'record', 'tui', 'sample'].includes(command)) {
    console.error(USAGE);
    return 2;
  }
  if (command === 'sample') return printSamples();

  const keepDays = Number(process.env['VMSTATINFO_KEEP_DAYS'] || 7);
  if (!Number.isInteger(keepDays) || keepDays < 1 || keepDays > 365) {
    console.error('VMSTATINFO_KEEP_DAYS must be a whole number from 1 to 365');
    return 2;
  }
  const dbPath = databasePath();

  if (command === 'record') {
    if (withParent) endWithParent();
    const lock = await lockRecording(dbPath, (line) => console.log(`${formatUtc(Date.now())}  ${line}`));
    // The single file must not depend on what is installed. In the image, vmstat is always the right one.
    const code = await record({ dbPath, keepDays, ...(isSea() ? { command: [process.execPath, 'sample'] } : {}) });
    lock.close();
    return code;
  }

  const { runTui } = await import('./ui/run.js');
  if (command === 'tui') return runTui(dbPath);
  const companion = new Companion();
  const code = await runTui(dbPath, companion);
  await companion.stop();
  if (companion.problem) console.error(`Recording had a problem: ${companion.problem}`);
  return code;
}

// Explicitly: nothing that is still open may keep a recorder alive that no longer records.
process.exit(await main());
