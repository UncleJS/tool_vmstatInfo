// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

// The recorder that belongs to an open screen: a second process of this program.
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { isSea } from 'node:sea';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';

const SQLITE_BUSY = 5;
const RETRY_MS = 5000;

/**
 * Waits until no other process records into this database. The lock is one of SQLite on a file of its
 * own, so the system releases it when the process ends, whatever the reason.
 */
export async function lockRecording(dbPath: string, log: (line: string) => void): Promise<DatabaseSync> {
  const lock = new DatabaseSync(`${dbPath}.lock`, { timeout: 0 });
  for (let tries = 0; ; tries++) {
    try {
      lock.exec('BEGIN EXCLUSIVE');
      return lock;
    } catch (e) {
      if (((e as { errcode?: number }).errcode ?? 0) % 256 !== SQLITE_BUSY) throw e;
      if (tries === 0) log('another recorder is running, waiting for it to end');
      await sleep(1000);
    }
  }
}

/** Ends this process when its parent is gone: then the pipe to its input closes. */
export function endWithParent(): void {
  process.stdin.on('end', () => process.kill(process.pid, 'SIGTERM'));
  process.stdin.resume();
}

export class Companion {
  /** The last error of the recorder. */
  problem = '';
  #child: ChildProcess | null = null;
  #retry: NodeJS.Timeout | undefined;
  #stopped = false;

  start(): void {
    // A single-file program has no script name.
    const script = isSea() ? [] : [process.argv[1] as string];
    const child = spawn(process.execPath, [...script, 'record', '--with-parent'], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.#child = child;
    child.on('error', (e) => (this.problem = e.message));
    child.stdin.on('error', () => {}); // it ended first
    for (const output of [child.stdout, child.stderr]) {
      createInterface({ input: output }).on('line', (line) => {
        // "ERROR: ..." from the recorder, "Error: ..." from Node
        if (/\b(ERROR|\w*Error): /.test(line)) this.problem = line;
      });
    }
    child.on('close', () => {
      this.#child = null;
      if (!this.#stopped) this.#retry = setTimeout(() => this.start(), RETRY_MS);
    });
  }

  async stop(): Promise<void> {
    this.#stopped = true;
    clearTimeout(this.#retry);
    const child = this.#child;
    if (!child) return;
    child.stdin?.end();
    await Promise.race([once(child, 'close'), sleep(3000)]);
    if (this.#child) child.kill('SIGKILL');
  }
}
