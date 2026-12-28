// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { parseArgs } from 'node:util';
import { record } from './recorder.js';

const USAGE = `Usage: vmstatinfo <command>
  record   run vmstat and store every sample
  tui      show the graphs, the analysis and the raw data
Environment:
  VMSTATINFO_DB          database file (default /data/vmstat.db)
  VMSTATINFO_KEEP_DAYS   days to keep, 1 to 365 (default 7)`;

const dbPath = process.env['VMSTATINFO_DB'] || '/data/vmstat.db';

async function main(): Promise<number> {
  let command: string | undefined;
  try {
    const { values, positionals } = parseArgs({
      allowPositionals: true,
      options: { help: { type: 'boolean', short: 'h' } },
    });
    if (values.help) {
      console.log(USAGE);
      return 0;
    }
    if (positionals.length === 1) command = positionals[0];
  } catch (e) {
    console.error((e as Error).message);
  }
  if (command === 'record') {
    const keepDays = Number(process.env['VMSTATINFO_KEEP_DAYS'] || 7);
    if (!Number.isInteger(keepDays) || keepDays < 1 || keepDays > 365) {
      console.error('VMSTATINFO_KEEP_DAYS must be a whole number from 1 to 365');
      return 2;
    }
    return record({ dbPath, keepDays });
  }
  if (command === 'tui') {
    const { runTui } = await import('./ui/run.js');
    return runTui(dbPath);
  }
  console.error(USAGE);
  return 2;
}

// Explicitly: nothing that is still open may keep a recorder alive that no longer records.
process.exit(await main());
