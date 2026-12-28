#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 UncleJS
set -euo pipefail
# shellcheck source=scripts/common.sh
source "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/common.sh"

usage() { cat <<U
Usage: scripts/package.sh [-h|--help]
Builds release/vmstatinfo-installer.sh, one file that installs the program on any 64-bit Linux machine with an
Intel, AMD or ARM processor. That machine needs no Podman, Node.js or vmstat.
U
}
only_help "$@"

[[ "$(uname -m)" == x86_64 ]] || die "build the installer on an Intel or AMD machine; it then also contains the ARM program"
check_prereqs
limit_cpu
podman build --cgroup-parent "$BUILD_SLICE" --target package -t "$PACKAGE_IMAGE" -f Containerfile .
box="$(podman create --label "project=$PROJECT" --network none "$PACKAGE_IMAGE")"
trap 'podman rm "$box" >/dev/null' EXIT
mkdir -p release
podman cp "$box:/out/vmstatinfo-installer.sh" release/new
mv release/new release/vmstatinfo-installer.sh
prune_old_images
log "built release/vmstatinfo-installer.sh ($(du -h release/vmstatinfo-installer.sh | cut -f1))"
