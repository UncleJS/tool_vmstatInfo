// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

// Turns the database into what the screens show. No terminal code in here.
import { statSync } from 'node:fs';
import { EventHistory, type PastEvent } from './events.js';
import { evaluate, LIMITS, memoryTrend, MIN_SAMPLES, verdict, WINDOW_MS } from './rules.js';
import { NotReadyError, Store } from './store.js';
import { formatDuration } from './timefmt.js';
import type { Baseline, Finding, Host, Sample, Series, Severity } from './types.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** The recorder writes every second; after this long something is wrong. */
export const STALE_MS = 10_000;
/** Minutes of history that are checked for events per poll, so that the keys stay quick. */
const EVENT_CHUNK = 240;

export interface View {
  /** Time shown in the graphs. */
  windowMs: number;
  /** End of the graphs; null follows the present. */
  endMs: number | null;
  /** Columns in a graph. */
  slots: number;
  /** Rows of raw data. */
  rawRows: number;
}

export interface Snapshot {
  state: 'waiting' | 'error' | 'ok';
  message: string;
  nowMs: number;
  live: boolean;
  /** True when the present is shown but the recorder has stopped. */
  stale: boolean;
  endMs: number;
  firstMs: number;
  lastMs: number;
  host: Host;
  baseline: Baseline | null;
  series: Series;
  /** Rows up to endMs; near the start of the recording also later ones, to fill the screen. */
  raw: Sample[];
  /** Samples of the last 60 s that the analysis is based on. */
  recent: Sample[];
  /** The newest sample at the end of the graphs, if there is one near it. */
  current: Sample | null;
  findings: Finding[];
  headline: { severity: Severity; text: string };
  events: PastEvent[];
  /** 0 to 1: how much of the last 24 hours has been checked for events. */
  eventsProgress: number;
}

const NO_HOST: Host = { cores: 1, memTotalKiB: 0, swapTotalKiB: 0 };

function empty(state: Snapshot['state'], message: string, nowMs: number): Snapshot {
  return {
    state, message, nowMs, live: true, stale: false, endMs: nowMs, firstMs: nowMs, lastMs: nowMs,
    host: NO_HOST, baseline: null, series: { fromMs: nowMs, bucketMs: 1000, buckets: [] }, raw: [], recent: [],
    current: null, findings: [], headline: { severity: 'info', text: message }, events: [], eventsProgress: 0,
  };
}

interface Cached<T> {
  key: string;
  untilMs: number;
  value: T;
}

export class Model {
  #path: string;
  #store: Store | null = null;
  #cache = new Map<string, Cached<unknown>>();
  #history = new EventHistory();
  #scannedTo = 0;
  #baselineReady = false;
  #polledMs = 0;
  #openedMs = 0;
  #stale = false;
  /** Tells whether the path still leads to the same file. */
  #file = '';

  constructor(dbPath: string) {
    this.#path = dbPath;
  }

  close(): void {
    this.#store?.close();
    this.#store = null;
    this.#cache.clear();
  }

  /** Checks the last 24 hours for events once more. */
  #rescan(): void {
    this.#history = new EventHistory();
    this.#scannedTo = 0;
  }

  poll(view: View, nowMs = Date.now()): Snapshot {
    if (nowMs < this.#polledMs - 5000) { // the clock was set back
      this.#cache.clear();
      this.#rescan();
      this.#openedMs = 0;
    }
    this.#polledMs = nowMs;
    // No new data: the recorder may have started a new file, so open it again now and then.
    if (this.#stale && nowMs - this.#openedMs > STALE_MS) this.close();
    try {
      if (!this.#store) {
        this.#store = Store.openReader(this.#path);
        this.#openedMs = nowMs;
        const { ino, birthtimeMs } = statSync(this.#path);
        if (this.#file !== `${ino}/${birthtimeMs}`) {
          this.#file = `${ino}/${birthtimeMs}`;
          this.#baselineReady = false;
          this.#rescan();
        }
      }
      const snap = this.#read(this.#store, view, nowMs);
      this.#stale = snap.stale || snap.state === 'waiting';
      return snap;
    } catch (e) {
      this.close();
      if (e instanceof NotReadyError) return empty('waiting', 'Waiting for the recorder to store its first data', nowMs);
      return empty('error', `Cannot read the database: ${(e as Error).message}`, nowMs);
    }
  }

  #cached<T>(name: string, key: string, nowMs: number, keepMs: number, make: () => T): T {
    const hit = this.#cache.get(name) as Cached<T> | undefined;
    if (hit && hit.key === key && nowMs < hit.untilMs) return hit.value;
    const value = make();
    this.#cache.set(name, { key, untilMs: nowMs + keepMs, value });
    return value;
  }

  #read(store: Store, view: View, nowMs: number): Snapshot {
    const extent = store.extent(nowMs);
    const host = store.host();
    if (!extent || !host) return empty('waiting', 'Waiting for the recorder to store its first data', nowMs);

    const live = view.endMs === null;
    const endMs = view.endMs ?? nowMs;
    // At least 2 s, because vmstat's seconds are not exact. A very wide screen then gets fewer slots.
    const bucketMs = Math.max(2000, Math.ceil(view.windowMs / Math.max(1, view.slots)));
    const slots = Math.ceil(view.windowMs / bucketMs);
    // Live, the graph ends at the newest sample: a slot that has just begun is no gap.
    const stale = live && nowMs - extent.lastMs > STALE_MS;
    const lastMs = live && !stale ? extent.lastMs : endMs;
    const toMs = Math.ceil((lastMs + 1) / bucketMs) * bucketMs;
    const fromMs = toMs - slots * bucketMs;
    const series = this.#cached('series', `${fromMs}/${bucketMs}/${slots}/${view.endMs}`, nowMs,
      live ? Math.min(bucketMs / 4, 10_000) : 10_000, () => store.series(fromMs, bucketMs, slots, endMs));

    // With little data it changes quickly.
    const baseline = this.#cached('baseline', '', nowMs, this.#baselineReady ? 10 * MINUTE : 30_000,
      () => store.baseline(nowMs - DAY, nowMs + 1));
    if (!this.#baselineReady && baseline && baseline.samples >= LIMITS.baselineMinSamples) {
      this.#baselineReady = true;
      this.#rescan(); // the minutes before could not be compared with anything
    }
    const recent = store.samples(endMs - WINDOW_MS + 1, endMs + 1);
    const last = recent.at(-1) ?? null;
    const current = !stale && last && endMs - last.t <= STALE_MS ? last : null;

    const findings = current ? evaluate(recent, host, baseline) : [];
    if (current) {
      const trendTo = Math.floor(endMs / MINUTE) * MINUTE;
      const trend = this.#cached('trend', String(trendTo), nowMs, MINUTE,
        () => memoryTrend(store.series(trendTo - 60 * MINUTE, MINUTE, 60), host));
      if (trend) findings.push(trend);
      const rank: Severity[] = ['critical', 'warning', 'info', 'ok'];
      findings.sort((a, b) => rank.indexOf(a.severity) - rank.indexOf(b.severity));
    }

    let headline = verdict(findings);
    if (stale) {
      headline = {
        severity: 'critical',
        text: `No new data for ${formatDuration(nowMs - extent.lastMs)}: the recorder is not running`,
      };
    } else if (!current) headline = { severity: 'info', text: 'Nothing was recorded at this moment' };
    else if (recent.length < MIN_SAMPLES) headline = { severity: 'info', text: 'Collecting the first samples' };

    const eventsProgress = this.#scan(store, host, baseline, extent, nowMs);
    const rows = Math.max(1, view.rawRows);
    const raw = store.lastSamples(endMs, rows);
    if (!live && raw.length < rows) {
      raw.push(...store.nextSamples(endMs, rows - raw.length).filter((s) => s.t <= extent.lastMs));
    }
    return {
      state: 'ok', message: '', nowMs, live, stale, endMs, firstMs: extent.firstMs, lastMs: extent.lastMs,
      host, baseline, series, raw, current, findings, headline,
      recent: current ? recent : [],
      events: this.#history.list(), eventsProgress,
    };
  }

  /** Checks the next part of the last 24 hours, minute by minute. */
  #scan(store: Store, host: Host, baseline: Baseline | null, extent: { firstMs: number; lastMs: number }, nowMs: number): number {
    const startMs = Math.floor(Math.max(extent.firstMs, nowMs - DAY) / WINDOW_MS) * WINDOW_MS;
    // A minute is complete once a later sample exists: a blocked disk can delay the samples for long.
    const completeMs = Math.floor(extent.lastMs / WINDOW_MS) * WINDOW_MS;
    // When nothing follows, the last minute is checked as it is, and again when it changes.
    const endMs = nowMs - extent.lastMs > WINDOW_MS ? completeMs + WINDOW_MS : completeMs;
    const fromMs = Math.max(this.#scannedTo, startMs);
    const toMs = Math.min(endMs, fromMs + EVENT_CHUNK * WINDOW_MS);
    if (toMs > fromMs) {
      const samples = store.samples(fromMs, toMs);
      let i = 0;
      for (let w = fromMs; w < toMs; w += WINDOW_MS) {
        const begin = i;
        while (i < samples.length && (samples[i] as Sample).t < w + WINDOW_MS) i++;
        this.#history.add(w, samples.slice(begin, i), host, baseline);
      }
      this.#scannedTo = Math.min(toMs, completeMs);
      this.#history.expire(nowMs - DAY);
    }
    return endMs <= startMs ? 1 : Math.min(1, (Math.max(toMs, fromMs) - startMs) / (endMs - startMs));
  }

  /** Raw tab: the moment `steps` samples earlier (negative) or later (positive). */
  step(fromMs: number, steps: number): number | null {
    if (!this.#store) return null;
    try {
      const rows = steps < 0
        ? this.#store.lastSamples(fromMs, 1 - steps)
        : this.#store.nextSamples(fromMs, steps);
      return (steps < 0 ? rows[0] : rows.at(-1))?.t ?? null;
    } catch {
      this.close(); // the next poll opens it again and shows what is wrong
      return null;
    }
  }
}
