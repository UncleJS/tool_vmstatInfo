// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

import { render } from 'ink';
import type { Companion } from '../companion.js';
import { Model } from '../model.js';
import { ProcSampler } from '../procs.js';
import { App } from './App.js';

export async function runTui(dbPath: string, companion?: Companion): Promise<number> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.error('The screen needs a terminal.');
    return 2;
  }
  companion?.start();
  const model = new Model(dbPath);
  try {
    const app = render(<App model={model} sampler={new ProcSampler()} problem={() => companion?.problem ?? ''} />, {
      alternateScreen: true,
      incrementalRendering: true,
      maxFps: 15,
    });
    await app.waitUntilExit();
    return 0;
  } finally {
    model.close();
  }
}
