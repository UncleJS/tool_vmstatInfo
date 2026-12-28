# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
# vmstatInfo: one image for the recorder ("record") and the terminal UI ("tui").

# Debian trixie on purpose: its procps is 4.0.4, which has the "gu" column.
FROM docker.io/library/node:26-trixie-slim AS base
LABEL project="vmstatinfo"
RUN apt-get update \
 && apt-get install -y --no-install-recommends procps \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS build
LABEL project="vmstatinfo"
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src src
COPY test test
RUN npm run build

# Libraries that a machine may not have, for both processors. From an old system on purpose: they then also run on
# every newer one.
FROM docker.io/rockylinux/rockylinux:8 AS libraries
LABEL project="vmstatinfo"
RUN dnf -y -q install dnf-plugins-core cpio findutils \
 && for arch in x86_64 aarch64; do \
      mkdir -p "/rpm/$arch" "/libraries/$arch" && cd "/rpm/$arch" \
      && dnf -q download --forcearch "$arch" --arch "$arch" libatomic libstdc++ libgcc \
      && for rpm in *.rpm; do rpm2cpio "$rpm" | cpio -idm --quiet; done \
      && for lib in libatomic.so.1 libstdc++.so.6 libgcc_s.so.1; do \
           cp -L "$(find . -name "$lib" | head -n 1)" "/libraries/$arch/$lib" || exit 1; done || exit 1; \
    done

# The installer: one file with the program for both processors. It needs no Podman, Node.js or vmstat.
FROM build AS package
LABEL project="vmstatinfo"
RUN apt-get update \
 && apt-get install -y --no-install-recommends patchelf \
 && rm -rf /var/lib/apt/lists/*
COPY --from=libraries /libraries /libraries
COPY LICENSE ./
COPY packaging packaging
RUN sh packaging/build.sh

# tmux gives the tests a real terminal to drive.
FROM base AS test
LABEL project="vmstatinfo"
RUN apt-get update \
 && apt-get install -y --no-install-recommends tmux tzdata \
 && rm -rf /var/lib/apt/lists/*
COPY --from=build /app /app
RUN mkdir /data && chown node:node /data
USER node
CMD ["npm", "test"]

FROM base AS deps
LABEL project="vmstatinfo"
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM base AS runtime
LABEL project="vmstatinfo"
# A small young generation: the screen redraws every second and would otherwise keep about 50 MB more.
ENV NODE_ENV=production NODE_OPTIONS=--max-semi-space-size=1 VMSTATINFO_DB=/data/vmstat.db
COPY --from=deps /app/node_modules node_modules
COPY package.json LICENSE ./
COPY --from=build /app/dist/src dist/src
# A new named volume takes over the owner of this folder.
RUN mkdir /data && chown node:node /data
USER node
ENTRYPOINT ["node", "/app/dist/src/cli.js"]
CMD ["--help"]
