#!/bin/sh
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
# Runs inside the image build: makes the program for both processors and puts them into the installer.
set -eu

# Ink loads its developer tools only when they are installed, but the bundler wants to see a file.
echo 'export default {};' > no-devtools.js
npx esbuild dist/src/cli.js --bundle --platform=node --format=esm --outfile=bundle.mjs \
  --alias:react-devtools-core=./no-devtools.js \
  --banner:js="import { createRequire } from 'node:module'; const require = createRequire(process.execPath);"

node packaging/fetch-node-arm.mjs
tar -xzf node-arm.tar.gz --strip-components=2 --wildcards '*/bin/node'
mv node node-aarch64
cp "$(command -v node)" node-x86_64

for arch in x86_64 aarch64; do
  # The program looks for its libraries in its own folder. ARM machines can have pages of 64 KiB.
  # shellcheck disable=SC2016
  patchelf --page-size 65536 --force-rpath --set-rpath '$ORIGIN/lib' "node-$arch"
  mkdir -p "/out/$arch"
  cp -R "/libraries/$arch" "/out/$arch/lib"
  cp LICENSE "/out/$arch/"
  echo "{ \"main\": \"bundle.mjs\", \"mainFormat\": \"module\", \"executable\": \"node-$arch\",
    \"output\": \"/out/$arch/vmstatinfo\", \"disableExperimentalSEAWarning\": true,
    \"execArgv\": [\"--max-semi-space-size=1\"] }" > sea.json
  node --build-sea sea.json
  tar -C "/out/$arch" --owner=0 --group=0 -czf "/out/$arch.tar.gz" vmstatinfo lib LICENSE
done
/out/x86_64/vmstatinfo --help

tar -C /out -cf payload.tar x86_64.tar.gz aarch64.tar.gz
cat packaging/installer.sh payload.tar > /out/vmstatinfo-installer.sh
chmod 755 /out/vmstatinfo-installer.sh
