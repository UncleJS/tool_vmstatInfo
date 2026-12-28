// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

// All database access. SQLite through Node's own node:sqlite.
import { existsSync, renameSync, rmSync } from 'node:fs';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import { COLUMNS, type Baseline, type Bucket, type Host, type Sample, type Series, type Values } from './types.js';

const SCHEMA_VERSION = 1;
const Q = COLUMNS.map((c) => `"${c}"`); // "in" is an SQL keyword
const SCHEMA = `
  CREATE TABLE samples (
    sampled_UTC INTEGER PRIMARY KEY, -- epoch milliseconds
    ${COLUMNS.map((c) => `"${c}" INTEGER${c === 'gu' ? '' : ' NOT NULL'}`).join(',\n    ')}
  ) STRICT;
  CREATE TABLE host (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    cores INTEGER NOT NULL,
    mem_total_kib INTEGER NOT NULL,
    swap_total_kib INTEGER NOT NULL,
    updated_UTC INTEGER NOT NULL -- epoch milliseconds
  ) STRICT;
  PRAGMA user_version = ${SCHEMA_VERSION};
`;

type Row = Record<string, number | null>;

function toSample(row: Row): Sample {
  const s: Row = { t: row['sampled_UTC'] as number };
  for (const c of COLUMNS) s[c] = row[c] ?? null;
  return s as unknown as Sample;
}

/** The recorder has not created the database yet. */
export class NotReadyError extends Error {}

/** SQLite says that the file is broken (SQLITE_CORRUPT) or no database at all (SQLITE_NOTADB). */
export function isDamaged(e: unknown): boolean {
  const code = (e as { errcode?: number }).errcode;
  return code !== undefined && [11, 26].includes(code & 0xff);
}

/** Moves a damaged database and its helper files out of the way, and returns the new name. */
export function setAside(path: string): string {
  const to = `${path}.damaged`;
  // Helper files of an earlier one would be applied to this one.
  for (const suffix of ['', '-wal', '-shm']) rmSync(to + suffix, { force: true });
  for (const suffix of ['', '-wal', '-shm']) {
    if (existsSync(path + suffix)) renameSync(path + suffix, to + suffix);
  }
  return to;
}

export class Store {
  #db: DatabaseSync;
  #statements = new Map<string, StatementSync>();

  private constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /** For the recorder: creates the database when needed. */
  static openWriter(path: string): Store {
    const db = new DatabaseSync(path, { timeout: 5000 });
    try {
      db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA journal_size_limit = 4194304;');
      const version = userVersion(db);
      if (version === 0) db.exec(`BEGIN IMMEDIATE; ${SCHEMA} COMMIT;`);
      else checkVersion(version);
    } catch (e) {
      db.close();
      throw e;
    }
    return new Store(db);
  }

  /** For the TUI: can read only, whatever the state of the file. */
  static openReader(path: string): Store {
    if (!existsSync(path)) throw new NotReadyError('no database yet');
    const db = new DatabaseSync(path, { timeout: 2000 });
    try {
      db.exec('PRAGMA query_only = ON;');
      const version = userVersion(db);
      if (version === 0) throw new NotReadyError('the database is still empty');
      checkVersion(version);
    } catch (e) {
      db.close();
      throw e;
    }
    return new Store(db);
  }

  close(): void {
    this.#db.close();
  }

  #prepare(sql: string): StatementSync {
    let st = this.#statements.get(sql);
    if (!st) this.#statements.set(sql, (st = this.#db.prepare(sql)));
    return st;
  }

  insert(s: Sample): void {
    this.#prepare(
      `INSERT OR REPLACE INTO samples (sampled_UTC, ${Q.join(', ')}) VALUES (?${', ?'.repeat(Q.length)})`,
    ).run(s.t, ...COLUMNS.map((c) => s[c]));
  }

  /** Deletes up to `limit` samples before the given time; SQLite uses their space again. */
  expire(beforeMs: number, limit: number): number {
    return Number(this.#prepare(
      `DELETE FROM samples WHERE sampled_UTC IN
        (SELECT sampled_UTC FROM samples WHERE sampled_UTC < ? ORDER BY sampled_UTC LIMIT ?)`,
    ).run(beforeMs, limit).changes);
  }

  setHost(h: Host, nowMs: number): void {
    this.#prepare(
      `INSERT OR REPLACE INTO host (id, cores, mem_total_kib, swap_total_kib, updated_UTC) VALUES (1, ?, ?, ?, ?)`,
    ).run(h.cores, h.memTotalKiB, h.swapTotalKiB, nowMs);
  }

  host(): Host | null {
    const r = this.#prepare('SELECT * FROM host WHERE id = 1').get() as Row | undefined;
    if (!r) return null;
    return {
      cores: r['cores'] as number,
      memTotalKiB: r['mem_total_kib'] as number,
      swapTotalKiB: r['swap_total_kib'] as number,
    };
  }

  /** First and last recorded moment up to now. Later samples do not count: the clock was ahead for a while. */
  extent(nowMs: number): { firstMs: number; lastMs: number } | null {
    const r = this.#prepare(
      `SELECT (SELECT min(sampled_UTC) FROM samples WHERE sampled_UTC <= ?) AS a,
        (SELECT max(sampled_UTC) FROM samples WHERE sampled_UTC <= ?) AS b`,
    ).get(nowMs, nowMs) as Row;
    return r['a'] == null || r['b'] == null ? null : { firstMs: r['a'], lastMs: r['b'] };
  }

  /** Samples in [fromMs, toMs), oldest first. */
  samples(fromMs: number, toMs: number): Sample[] {
    const rows = this.#prepare(
      'SELECT * FROM samples WHERE sampled_UTC >= ? AND sampled_UTC < ? ORDER BY sampled_UTC',
    ).all(fromMs, toMs) as Row[];
    return rows.map(toSample);
  }

  /** The last `limit` samples up to and including untilMs, oldest first. */
  lastSamples(untilMs: number, limit: number): Sample[] {
    const rows = this.#prepare(
      'SELECT * FROM samples WHERE sampled_UTC <= ? ORDER BY sampled_UTC DESC LIMIT ?',
    ).all(untilMs, limit) as Row[];
    return rows.map(toSample).reverse();
  }

  /** The first `limit` samples after afterMs, oldest first. */
  nextSamples(afterMs: number, limit: number): Sample[] {
    const rows = this.#prepare(
      'SELECT * FROM samples WHERE sampled_UTC > ? ORDER BY sampled_UTC LIMIT ?',
    ).all(afterMs, limit) as Row[];
    return rows.map(toSample);
  }

  /** `count` slots of bucketMs from fromMs on, averaged by SQLite, without samples after untilMs. */
  series(fromMs: number, bucketMs: number, count: number, untilMs = Infinity): Series {
    // Node binds numbers as REAL, so the division needs the CAST.
    const sql = `SELECT CAST((sampled_UTC - ?) / ? AS INTEGER) AS i, count(*) AS n,
      ${COLUMNS.map((c) => `avg("${c}") AS "a_${c}", max("${c}") AS "m_${c}"`).join(', ')}
      , max(100 - id - wa - st) AS p_busy, max(bi + bo) AS p_disk, max(si + so) AS p_swap, max(r + b) AS p_tasks
      FROM samples WHERE sampled_UTC >= ? AND sampled_UTC < ? GROUP BY i ORDER BY i`;
    const toMs = Math.min(fromMs + bucketMs * count, untilMs + 1);
    const rows = this.#prepare(sql).all(fromMs, bucketMs, fromMs, toMs) as Row[];
    const buckets: (Bucket | null)[] = new Array<Bucket | null>(count).fill(null);
    for (const r of rows) {
      const i = r['i'] as number;
      const avg: Row = {};
      const max: Row = {};
      for (const c of COLUMNS) {
        avg[c] = r[`a_${c}`] ?? null;
        max[c] = r[`m_${c}`] ?? null;
      }
      const peak = {
        busy: r['p_busy'] as number,
        disk: r['p_disk'] as number,
        swap: r['p_swap'] as number,
        tasks: r['p_tasks'] as number,
      };
      buckets[i] = { t: fromMs + i * bucketMs, n: r['n'] as number, avg: avg as Values, max: max as Values, peak };
    }
    return { fromMs, bucketMs, buckets };
  }

  /** Medians over [fromMs, toMs), or null when nothing was recorded. */
  baseline(fromMs: number, toMs: number): Baseline | null {
    const where = 'FROM samples WHERE sampled_UTC >= ? AND sampled_UTC < ?';
    const n = (this.#prepare(`SELECT count(*) AS n ${where}`).get(fromMs, toMs) as Row)['n'] as number;
    if (n === 0) return null;
    const median = (c: 'in' | 'cs'): number =>
      (this.#prepare(`SELECT "${c}" AS v ${where} ORDER BY "${c}" LIMIT 1 OFFSET ?`)
        .get(fromMs, toMs, Math.floor(n / 2)) as Row)['v'] as number;
    return { samples: n, in: median('in'), cs: median('cs') };
  }
}

function userVersion(db: DatabaseSync): number {
  return (db.prepare('PRAGMA user_version').get() as Row)['user_version'] as number;
}

function checkVersion(version: number): void {
  if (version !== SCHEMA_VERSION) {
    throw new Error(`the database has schema version ${version}, this program needs ${SCHEMA_VERSION}`);
  }
}
