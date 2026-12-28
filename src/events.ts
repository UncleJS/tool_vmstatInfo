// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { evaluate, strain, WINDOW_MS } from './rules.js';
import type { Baseline, FindingId, Host, Sample } from './types.js';

export interface PastEvent {
  id: FindingId;
  /** The worst that was seen. */
  severity: 'warning' | 'critical';
  title: string;
  /** The numbers of the worst window. */
  evidence: string;
  startMs: number;
  endMs: number;
  /** Last sample of the worst window: the best moment to look at. */
  worstMs: number;
}

/** Warnings of the past: windows with the same finding become one event with a start and an end. */
export class EventHistory {
  /** In order of their start. `strain` is the one of the worst window. */
  #events: { event: PastEvent; strain: number }[] = [];

  /** Takes the samples of one window of WINDOW_MS. Call it in time order. */
  add(windowStartMs: number, samples: Sample[], host: Host, baseline: Baseline | null): void {
    const endMs = windowStartMs + WINDOW_MS;
    // Not the end of the window: the machine may have stopped in the middle of it.
    const worstMs = samples.at(-1)?.t ?? endMs;
    for (const { id, severity, title, evidence } of evaluate(samples, host, baseline)) {
      if (severity !== 'warning' && severity !== 'critical') continue;
      const now = strain(id, samples, host);
      const known = this.#events.findLast((e) => e.event.id === id);
      // At most one window in between, quiet or not recorded.
      if (!known || windowStartMs - known.event.endMs > WINDOW_MS) {
        this.#events.push({ event: { id, severity, title, evidence, startMs: windowStartMs, endMs, worstMs }, strain: now });
        continue;
      }
      const old = known.event;
      const worse = severity === old.severity ? now > known.strain : severity === 'critical';
      known.event = worse ? { id, severity, title, evidence, startMs: old.startMs, endMs, worstMs } : { ...old, endMs };
      if (worse) known.strain = now;
    }
  }

  /** Forgets events that ended before the given time. */
  expire(beforeMs: number): void {
    this.#events = this.#events.filter((e) => e.event.endMs > beforeMs);
  }

  /** Newest first. */
  list(): PastEvent[] {
    return this.#events.map((e) => ({ ...e.event })).reverse();
  }
}
