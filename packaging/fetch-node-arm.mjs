// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS

// Fetches the official Node.js for ARM in the version that runs this script, and checks it.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const name = `node-${process.version}-linux-arm64.tar.gz`;
const get = async (file) => {
  const r = await fetch(`https://nodejs.org/dist/${process.version}/${file}`);
  if (!r.ok) throw new Error(`${file}: ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
};
const [sums, archive] = await Promise.all([get('SHASUMS256.txt'), get(name)]);
const expected = sums.toString().split('\n').find((l) => l.endsWith(`  ${name}`))?.split(' ')[0];
if (createHash('sha256').update(archive).digest('hex') !== expected) throw new Error(`${name} has the wrong checksum`);
writeFileSync('node-arm.tar.gz', archive);
